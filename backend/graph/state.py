from typing import TypedDict, Optional
import operator


class AgentState(TypedDict):
    session_uuid: str
    requirement: str
    decision_mode: str           # "threshold" | "weighted_vote" | "debate"
    current_phase: str
    conversation_history: list
    current_proposal: str
    confidence_score: float
    pending_challenges: list
    active_agents: list[str]
    node_sequence: int
    final_output: Optional[str]
    human_intervention: Optional[dict]
    should_pause: bool
    iteration_count: int
    last_agent_response: Optional[dict]
    current_agent: Optional[str]
    last_speaker: Optional[str]
    # 快慢分流
    complexity: str              # "simple" | "medium" | "complex"
    active_agent_count: int      # 本次使用的 Agent 数量
    # 记忆
    memory_context: str          # 历史经验注入的上下文
    # 投票/辩论相关
    voting_phase: bool
    votes: dict                  # {"architect": "for", "security_expert": "against", ...}
    vote_round: int
    debate_active: bool
    debate_challenger: Optional[str]
    debate_round: int
    debate_turn: str             # "proposer" | "challenger"
    # 执行阶段
    execution_tasks: list              # 分解后的任务列表 [{"task_id", "title", "description", "assigned_agent", "expected_output", "depends_on", "status"}]
    execution_current_task_id: Optional[str]
    execution_task_index: int          # 当前执行到第几个任务
    execution_results: dict            # {task_id: {"output", "files_modified", "success"}}
    execution_project_root: Optional[str]  # 工作区路径
    execution_retry_count: int         # 验证失败重试计数
    verification_result: Optional[dict]    # {"passed", "errors", "summary"}
