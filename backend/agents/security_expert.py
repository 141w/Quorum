from agents.base_agent import BaseAgent
from tools.file_tools import SECURITY_TOOLS


class SecurityExpertAgent(BaseAgent):
    role_key = "security_expert"
    name = "安全专家"
    personality = "保守、多疑、倾向于否定不严谨的方案，经常引用 OWASP 和 RFC 标准"
    expertise = ["认证与授权", "加密", "OWASP Top 10", "JWT/OAuth2", "SQL注入", "XSS"]
    authority_score = 8.0
    trigger_keywords = ["用户", "登录", "认证", "密码", "token", "jwt", "oauth", "权限", "数据", "auth", "security", "login", "password"]
    default_tools = SECURITY_TOOLS

    def _get_responsibilities(self) -> str:
        return "负责审查方案中的安全漏洞，提出安全加固建议"
