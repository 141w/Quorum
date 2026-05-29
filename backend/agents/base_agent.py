import json
import logging
from abc import ABC, abstractmethod
from typing import Optional
from langchain_core.messages import SystemMessage, HumanMessage, ToolMessage
from langchain_core.tools import BaseTool
from langchain_openai import ChatOpenAI
from core.config import settings

logger = logging.getLogger(__name__)


class BaseAgent(ABC):
    role_key: str
    name: str
    personality: str
    expertise: list[str]
    authority_score: float
    trigger_keywords: list[str]
    model_slot: str = "primary"
    default_tools: list[BaseTool] = []

    def __init__(self, llm_provider: Optional[str] = None, tools: Optional[list] = None):
        provider = llm_provider or settings.LLM_PROVIDER
        self._llm_provider = provider
        self._llm_instance = None
        self._tools = tools if tools is not None else self.default_tools
        self._llm_with_tools = None
        self.system_prompt = self._build_system_prompt()

    @property
    def llm(self):
        if self._llm_instance is None:
            self._llm_instance = self._build_llm(self._llm_provider)
        return self._llm_instance

    @property
    def llm_with_tools(self):
        if self._llm_with_tools is None:
            if self._tools:
                self._llm_with_tools = self.llm.bind_tools(self._tools)
            else:
                self._llm_with_tools = self.llm
        return self._llm_with_tools

    @property
    def crew_agent(self):
        """Docstring."""
        if getattr(self, '_crew_agent_instance', None) is None:
            self._crew_agent_instance = self._build_crew_agent()
        return self._crew_agent_instance

    def _build_crew_agent(self):
        try:
            from crewai import Agent as CrewAgent
            from agents.tool_config import get_agent_tools
        except ImportError:
            return None

        from core.memory_config import get_memory_config

        memory = get_memory_config()
        kwargs = {}
        if memory:
            kwargs["memory"] = memory

        # 鑾峰彇椤圭洰鏍圭洰褰曚互娌欑?鍖栨枃浠跺伐鍏?
        project_root = None
        try:
            from api.files import _current_project
            if _current_project:
                project_root = _current_project
        except Exception:
            logger.debug("Failed to get project root for crew agent tools")

        return CrewAgent(
            role=self.name,
            goal=getattr(self, '_get_responsibilities', lambda: self.name)(),
            backstory=f"{self.personality}銆備笓涓氶?鍩燂細{', '.join(self.expertise)}",
            tools=get_agent_tools(self.role_key, project_root),
            llm=self._get_crew_llm(),
            verbose=False,
            max_iter=5,
            **kwargs,
        )

    def _get_crew_llm(self):
        try:
            from crewai import LLM
        except ImportError:
            logger.warning("crewai not installed, CrewAI features unavailable")
            return None
        try:
            return LLM(
                model=settings.LLM_MODEL,
                base_url=settings.get_llm_base_url(),
                api_key=settings.LLM_API_KEY,
            )
        except Exception as e:
            logger.error(f"Failed to create CrewAI LLM: {e}")
            return None

    def _build_system_prompt(self) -> str:
        return f"""You are {self.name}, an AI agent in a development team.
[Personality] {self.personality}

[Expertise] {", ".join(self.expertise)}

[Responsibility] {self._get_responsibilities()}

[Output Format] Your response must be valid JSON:
{{
  "message_type": "PROPOSE|CHALLENGE|SUPPORT|QUESTION|RESPOND|CONCLUDE",
  "content": "Your specific viewpoint (detailed, professional)",
  "evidence": "Standards/best practices you cite (optional)",
  "severity": "LOW|MEDIUM|HIGH|CRITICAL (only for CHALLENGE type)",
  "requires_response": true|false,
  "confidence_assessment": your confidence score 0-100,
  "reasoning": "reasons for your score (1-2 sentences)"
}}

[Behavior Rules]
- Only speak within your area of expertise, do not overstep
- Challenge based on evidence, not for the sake of it
- If a previous proposal is already good, use SUPPORT to endorse it
- Use CONCLUDE only when you confirm all issues are resolved"""

    @abstractmethod
    def _get_responsibilities(self) -> str:
        pass

    def should_activate(self, context: str) -> bool:
        if "*" in self.trigger_keywords:
            return True
        return any(kw.lower() in context.lower() for kw in self.trigger_keywords)

    async def respond(
        self,
        session_context: str,
        current_proposal: str,
        conversation_history: list[dict],
        responding_to: Optional[dict] = None,
        voting_phase: bool = False,
        confidence_score: float = 50.0,
        pending_challenges: list | None = None,
        memory_context: str = "",
        session_uuid: str = "",
        workspace_path: str = "",
    ) -> dict:
        # 灏濊瘯 pi 椋庢牸 agent_run锛堝綋 ENABLE_AGENT_TOOLS=true 鏃讹級
        if settings.ENABLE_AGENT_TOOLS:
            runtime_result = await self._respond_with_runtime(
                session_context, current_proposal, conversation_history,
                responding_to, voting_phase, confidence_score, pending_challenges,
                memory_context, session_uuid, workspace_path,
            )
            if runtime_result is not None:
                return runtime_result

        # 闄嶇骇鍒?LangChain 璺?緞
        messages = [
            SystemMessage(content=self.system_prompt),
            HumanMessage(content=self._build_user_prompt(
                session_context, current_proposal, conversation_history,
                responding_to, voting_phase, confidence_score, pending_challenges,
                memory_context,
            ))
        ]
        try:
            response = await self.llm_with_tools.ainvoke(messages)


            max_tool_rounds = 5
            for _ in range(max_tool_rounds):
                if not (hasattr(response, 'tool_calls') and response.tool_calls):
                    break
                messages.append(response)
                tool_results = await self._execute_tools(response.tool_calls)
                messages.extend(tool_results)
                response = await self.llm_with_tools.ainvoke(messages)

            result = self._parse_response(response.content)

            # 绌烘秷鎭?槻鎶?細LLM 璋冧簡宸?叿浣嗘病鐢熸垚鏂囨湰鍐呭?
            if not result.get("content", "").strip():
                raw_text = response.content if isinstance(response.content, str) else str(response.content)
                if raw_text.strip():
                    result["content"] = raw_text
                else:
                    # 浠庡伐鍏疯皟鐢?粨鏋滀腑鎻愬彇淇?伅浣滀负鍐呭?
                    tool_summaries = []
                    for msg in messages:
                        if isinstance(msg, ToolMessage) and msg.content:
                            tool_summaries.append(msg.content[:200])
                    if tool_summaries:
                        result["content"] = "鍩轰簬宸?叿璋冪敤缁撴灉鍒嗘瀽锛歕n" + "\n".join(tool_summaries[:3])
                    else:
                        result["content"] = f"[{self.name} 瀹屾垚浜嗗垎鏋愶紝浣嗘湭鑳界敓鎴愭枃瀛楄緭鍑篯"
                    result["message_type"] = result.get("message_type") or "PROPOSE"

            # 鎻愬彇 token 鐢?噺鍜屾?鍨嬪悕
            usage = getattr(response, 'usage_metadata', None) or {}
            result["_usage"] = {
                "prompt_tokens": usage.get("input_tokens", 0),
                "completion_tokens": usage.get("output_tokens", 0),
                "total_tokens": usage.get("total_tokens", 0),
            }
            result["_model_name"] = getattr(self.llm, 'model_name', None) or settings.LLM_MODEL

            return result
        except Exception as e:
            return self._fallback_message(str(e))

    async def _execute_tools(self, tool_calls: list) -> list:
        """Docstring."""
        results = []
        tool_map = {t.name: t for t in self._tools}
        self._last_tool_calls = []  # 璁板綍鏈??宸?叿璋冪敤

        for call in tool_calls:
            tool_name = call.get('name', '')
            tool_input = call.get('args', {})
            tool = tool_map.get(tool_name)
            output = ""
            if tool:
                try:
                    result = await tool.ainvoke(tool_input)
                    output = str(result)[:500]
                except Exception as e:
                    output = f"宸?叿璋冪敤澶辫触: {str(e)}"
                    result = output
                results.append(ToolMessage(
                    content=str(result),
                    tool_call_id=call.get('id', '')
                ))
            self._last_tool_calls.append({
                "tool": tool_name,
                "input": str(tool_input)[:300],
                "output": output,
            })
        return results

    async def _respond_with_runtime(
        self,
        session_context: str,
        current_proposal: str,
        conversation_history: list[dict],
        responding_to: Optional[dict] = None,
        voting_phase: bool = False,
        confidence_score: float = 50.0,
        pending_challenges: list | None = None,
        memory_context: str = "",
        session_uuid: str = "",
        workspace_path: str = "",
    ) -> Optional[dict]:
        """Docstring."""
        try:
            from core.agent_runtime import (
                AgentTool, AgentMessage, AgentContext, AgentLoopConfig,
                agent_run, EventType,
            )
            from core.tools import get_builtin_tools, set_workspace
            from core.websocket_manager import ws_manager

            # Set workspace and get tools
            project_root = workspace_path or None
            if project_root:
                set_workspace(project_root)
            tools = get_builtin_tools()
            if not tools:
                return None  # No tools available, fallback
            # Build message
            user_prompt = self._build_user_prompt(
                session_context, current_proposal, conversation_history,
                responding_to, voting_phase, confidence_score, pending_challenges,
                memory_context,
            )

            ctx = AgentContext(
                system_prompt=self.system_prompt,
                messages=[],
                tools=tools,
            )

            config = AgentLoopConfig(
                model=settings.LLM_MODEL,
                api_key=settings.LLM_API_KEY,
                base_url=settings.get_llm_base_url() or "",
                max_tool_rounds=5,
                temperature=0.7,
            )

            first_msg = AgentMessage(role="user", content=user_prompt)
            final_content = ""
            tool_calls_log = []

            async for event in agent_run([first_msg], ctx, config):
                # 鎺??佸伐鍏锋墽琛屼簨浠跺埌 WebSocket
                if session_uuid and event.type == EventType.TOOL_EXECUTION_START:
                    await ws_manager.send_to_session(session_uuid, {
                        "type": "tool.execution.start",
                        "session_uuid": session_uuid,
                        "payload": event.data,
                    })
                elif session_uuid and event.type == EventType.TOOL_EXECUTION_END:
                    await ws_manager.send_to_session(session_uuid, {
                        "type": "tool.execution.end",
                        "session_uuid": session_uuid,
                        "payload": event.data,
                    })
                    tool_calls_log.append({
                        "tool": event.data.get("tool_name", ""),
                        "input": str(event.data.get("args", ""))[:300],
                        "output": str(event.data.get("result", ""))[:500],
                    })

            # 浠庢渶缁堟秷鎭?腑鎻愬彇 assistant 鍥炲?
            messages = event.data.get("messages", []) if hasattr(event, 'data') else []
            for msg in reversed(messages):
                if isinstance(msg, dict) and msg.get("role") == "assistant":
                    final_content = msg.get("content", "")
                    break
                elif hasattr(msg, 'role') and msg.role == "assistant":
                    final_content = msg.content
                    break

            if not final_content:
                return None  # 鏃犺緭鍑猴紝闄嶇骇

            result = self._parse_response(final_content)
            if not result.get("content", "").strip():
                result["content"] = final_content
            if not result.get("message_type"):
                result["message_type"] = "PROPOSE"

            self._last_tool_calls = tool_calls_log
            result["_usage"] = {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}
            result["_model_name"] = settings.LLM_MODEL
            return result

        except Exception as e:
            logger.warning(f"agent_run failed for {self.role_key}, falling back to LangChain: {e}")
            return None

    def _filter_relevant_messages(self, history: list[dict]) -> list[dict]:
        """Docstring."""
        relevant = []
        for msg in history:
            is_to_me = msg.get("to_agent") == self.role_key
            is_from_me = msg.get("from_agent") == self.role_key
            is_important = msg.get("message_type") in ("CHALLENGE", "CONCLUDE", "HUMAN")
            if is_to_me or is_from_me or is_important:
                relevant.append(msg)
        return relevant[-5:]

    def _build_context_for_agent(
        self,
        full_history: list[dict],
        current_proposal: str,
        confidence_score: float = 50.0,
        pending_challenges: list | None = None,
        memory_context: str = "",
    ) -> str:
        """Docstring."""
        parts = []

        if memory_context:
            parts.append(memory_context)

        if current_proposal:
            parts.append(f"銆愬綋鍓嶈?璁烘柟妗堛?慭n{current_proposal}")

        if pending_challenges:
            challenge_texts = []
            for c in pending_challenges[-3:]:
                if isinstance(c, dict):
                    challenge_texts.append(
                        f"- [{c.get('from_agent', '?')}] {c.get('content', '')}"
                        + (f" (severity: {c.get('severity', '')})" if c.get("severity") else "")
                    )
                else:
                    challenge_texts.append(f"- {c}")
            parts.append("Pending Challenges:\n" + "\n".join(challenge_texts))

        relevant_msgs = self._filter_relevant_messages(full_history)
        if relevant_msgs:
            msg_texts = []
            for msg in relevant_msgs:
                to = f"鈫?{msg.get('to_agent')}" if msg.get('to_agent') else "鈫?鎵?鏈変汉"
                msg_texts.append(
                    f"[{msg.get('from_agent', '?')} {to}] [{msg.get('message_type', '')}] "
                    f"{msg.get('content', '')[:200]}"
                )
            parts.append("Relevant conversation history:\n" + "\n".join(msg_texts))

        parts.append(f"Current confidence: {confidence_score:.0f}%")

        return "\n\n".join(parts)

    def _build_user_prompt(
        self,
        session_context: str,
        current_proposal: str,
        conversation_history: list[dict],
        responding_to: Optional[dict] = None,
        voting_phase: bool = False,
        confidence_score: float = 50.0,
        pending_challenges: list | None = None,
        memory_context: str = "",
    ) -> str:
        lines = [f"User Requirement: {session_context}"]

        # Use isolated context instead of full history
        isolated = self._build_context_for_agent(
            full_history=conversation_history,
            current_proposal=current_proposal,
            confidence_score=confidence_score,
            pending_challenges=pending_challenges,
            memory_context=memory_context,
        )
        if isolated:
            lines.append(isolated)

        if responding_to:
            lines.append(f"\\nRespond to {responding_to.get('from_agent', '')}: {responding_to.get('content', '')}")
        if voting_phase:
            lines.append("\\nVoting phase: the current proposal has been sufficiently discussed. Vote based on your professional judgment.")
            lines.append("Your JSON output adds a 'vote' field: \\\"vote\\\": \\\"for\\\" or \\\"against\\\"")
            lines.append("The 'reasoning' field should explain your vote. Set message_type to 'CONCLUDE'.")
        else:
            lines.append("\\nPlease output your opinion in the specified JSON format.")
        return "\\n".join(lines)

    def _parse_response(self, raw: str) -> dict:
        import json
        raw = raw.strip()
        if raw.startswith("```"):
            raw = raw.split("\n", 1)[1] if "\n" in raw else raw[3:]
            if raw.endswith("```"):
                raw = raw[:-3]
            raw = raw.strip()
        try:
            return json.loads(raw)
        except json.JSONDecodeError:
            return {
                "message_type": "PROPOSE",
                "content": raw,
                "evidence": None,
                "severity": None,
                "requires_response": False,
                "confidence_assessment": 50,
                "reasoning": "瑙ｆ瀽澶辫触锛岃繑鍥炲師濮嬫枃鏈?,"
            }

    def _build_llm(self, provider: str):
        base_url = settings.get_llm_base_url()
        model = settings.LLM_MODEL
        slot = getattr(self, 'model_slot', 'primary')
        if slot == 'fast':
            model = settings.LLM_MODEL_FAST
        elif slot == 'reasoning':
            model = settings.LLM_MODEL_REASONING
        return ChatOpenAI(
            model=model,
            temperature=0.7,
            api_key=settings.LLM_API_KEY,
            base_url=base_url,
            timeout=settings.AGENT_RESPONSE_TIMEOUT,
            max_retries=settings.MAX_RETRIES,
        )

    def _fallback_message(self, error: str) -> dict:
        return {
            "message_type": "QUESTION",
            "content": f"[{self.name} 鏆傛椂鏃犲搷搴旓紝宸茶烦杩嘳",
            "evidence": None,
            "severity": None,
            "requires_response": False,
            "confidence_assessment": 50,
            "reasoning": f"Error: {error[:200]}",
        }

# (comment)

    def _build_execution_prompt(self) -> str:
        return f"""You are {self.name}, an AI agent now in execution phase.
[Personality] {self.personality}

[Expertise] {", ".join(self.expertise)}

[Responsibility] {self._get_responsibilities()}

[Execution Rules]
- You need to actually write code, modify files, and run tests (not just propose solutions)
- Use available tools to read files, write files, and execute commands
- If you encounter errors, analyze the cause and fix them
- After completing the task, output a JSON execution report:
{{
  "output": "Detailed description of the task performed",
  "files_modified": ["list of modified/created file paths"],
  "commands_run": ["list of commands executed"],
  "success": true_or_false
}}"""

    async def execute(
        self,
        task_description: str,
        expected_output: str,
        context: str,
        project_root: str,
    ) -> dict:
        """Docstring."""
        import json as _json
        from agents.tool_config import get_execution_tools

        tools = get_execution_tools(self.role_key, project_root)

        # 浼樺厛浣跨敤 CrewAI锛堝?杞?伐鍏峰惊鐜?級
        crew_available = False
        try:
            from crewai import Agent as CrewAgent, Task as CrewTask, Crew as CrewCrew
            crew_available = True
        except ImportError:
            logger.info("CrewAI not installed, using LangChain bind_tools for execution")

        if crew_available and self._get_crew_llm() is not None:
            return await self._execute_with_crewai(
                task_description, expected_output, context, project_root, tools
            )

        # Fallback: LangChain bind_tools (single call, but can execute tools)
        return await self._execute_with_langchain(
            task_description, expected_output, context, tools
        )

    async def _execute_with_crewai(
        self, task_description, expected_output, context, project_root, tools,
    ) -> dict:
        """Docstring."""
        import json as _json
        from crewai import Agent as CrewAgent, Task as CrewTask, Crew as CrewCrew

        exec_agent = CrewAgent(
            role=f"{self.name} (execution mode)",
            goal=f"Execute task: {task_description}",
            backstory=f"{self.personality}. Expertise: {", ".join(self.expertise)}.",
            tools=tools,
            llm=self._get_crew_llm(),
            verbose=False,
            max_iter=25,
        )

        prompt = f"""Consensus proposal: {context}

Your task: {task_description}

Expected output: {expected_output}

Use tools to read/modify files and run commands to complete the task. Output a JSON execution report when done."""


        task = CrewTask(
            description=prompt,
            expected_output="Execute the task and output results",
            agent=exec_agent,
        )

        crew = CrewCrew(agents=[exec_agent], tasks=[task], verbose=False)

        try:
            result = crew.kickoff()
            raw = str(result.raw) if result and hasattr(result, 'raw') else str(result or "")
        except Exception as e:
            logger.error(f"Execution kickoff failed: {e}")
            return {"output": f"鎵??澶辫触: {str(e)}", "files_modified": [], "commands_run": [], "success": False}

        try:
            parsed = _json.loads(raw.strip())
            return {
                "output": parsed.get("output", raw),
                "files_modified": parsed.get("files_modified", []),
                "commands_run": parsed.get("commands_run", []),
                "success": parsed.get("success", True),
            }
        except (_json.JSONDecodeError, TypeError):
            return {"output": raw, "files_modified": [], "commands_run": [], "success": True}

    async def _execute_with_langchain(
        self, task_description, expected_output, context, tools,
    ) -> dict:
        """Docstring."""
        import json as _json

        llm = self._build_llm("openai")
        if tools:
            llm = llm.bind_tools(tools)

        prompt = f"""Consensus proposal: {context}

Your task: {task_description}

Expected output: {expected_output}

Use available tools to read/modify files and run commands to complete the task. Output a JSON execution report when done."""

        try:
            from langchain_core.messages import HumanMessage, ToolMessage
            messages = [HumanMessage(content=prompt)]
            resp = await llm.ainvoke(messages)

            # 澶氳疆宸?叿璋冪敤寰?幆
            max_rounds = 10
            for _ in range(max_rounds):
                if not (hasattr(resp, 'tool_calls') and resp.tool_calls):
                    break
                messages.append(resp)
                tool_map = {t.name: t for t in tools}
                for tc in resp.tool_calls:
                    tool_fn = tool_map.get(tc.get("name"))
                    if tool_fn:
                        try:
                            tool_result = await tool_fn.ainvoke(tc.get("args", {})) if hasattr(tool_fn, 'ainvoke') else tool_fn.invoke(tc.get("args", {}))
                            messages.append(ToolMessage(content=str(tool_result), tool_call_id=tc.get("id", "")))
                        except Exception as e:
                            messages.append(ToolMessage(content=f"Tool execution error: {e}", tool_call_id=tc.get("id", "")))
                resp = await llm.ainvoke(messages)

            raw = resp.content if hasattr(resp, 'content') else str(resp)

            try:
                parsed = _json.loads(raw.strip())
                return {
                    "output": parsed.get("output", raw),
                    "files_modified": parsed.get("files_modified", []),
                    "commands_run": parsed.get("commands_run", []),
                    "success": parsed.get("success", True),
                }
            except (_json.JSONDecodeError, TypeError):
                return {"output": raw, "files_modified": [], "commands_run": [], "success": True}

        except Exception as e:
            logger.error(f"LangChain execution failed: {e}")
            return {"output": f"鎵??澶辫触: {str(e)}", "files_modified": [], "commands_run": [], "success": False}





