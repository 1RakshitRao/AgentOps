"""
AgentOps — Prompt Manager
All prompts live here. Nothing else. No prompt strings anywhere else in the codebase.

Design rules:
1. Classify prompts → always short, always JSON output, max 300 tokens
2. Enrich prompts  → medium, per domain, max 200 tokens
3. Act prompts     → domain-specific, numbered outputs, max 250 tokens
4. Every prompt has a token budget enforced inside the string itself
5. V1 = shortest that works. V2 = adds examples when V1 misclassifies.
"""

from dataclasses import dataclass
from app.models.schemas import Domain


# ── Prompt Config ─────────────────────────────────────────────────────────────

@dataclass
class PromptConfig:
    system: str
    max_tokens: int
    temperature: float = 0.1
    version: str = "v1"


# ── Classifier Prompts ────────────────────────────────────────────────────────
# Always uses HAIKU/fast tier. JSON output only. No prose.

CLASSIFIER_V1 = """AgentOps classifier. Return ONLY valid JSON. First character must be {. No markdown. No explanation.

Domains: incident_management, knowledge_qa, sales_intelligence, rfp_response, compliance_monitoring, customer_support, hr_policy, vendor_risk, unknown

Complexity: 0.0-0.4 simple | 0.4-0.75 moderate | 0.75-1.0 complex
Priority: critical, high, medium, low

{"domain":"<domain>","priority":"<priority>","complexity_score":<0.0-1.0>,"confidence":<0.0-1.0>,"reasoning":"<one sentence>","extracted_entities":{"key_terms":[],"systems_mentioned":[],"urgency_signals":[]}}"""

CLASSIFIER_V2 = """AgentOps classifier. Return ONLY valid JSON. First character must be {. No markdown. No explanation.

Domains:
- incident_management: IT alerts, outages, CPU/memory/latency, DevOps incidents
- knowledge_qa: Employee questions about internal docs, policies, how-to
- sales_intelligence: CRM updates, deal notes, transcripts, competitor mentions
- rfp_response: RFP documents, proposal requests, bid responses
- compliance_monitoring: Regulatory updates, policy gaps, audit findings
- customer_support: External customer issues, tickets, bug reports
- hr_policy: HR questions, benefits, PTO, onboarding
- vendor_risk: Vendor onboarding, supplier docs, sanctions checks
- unknown: Cannot determine

Complexity: 0.0-0.4 simple | 0.4-0.75 moderate | 0.75-1.0 complex
Priority: critical (system down), high (degraded/at-risk), medium (standard), low (informational)

Examples:
"CPU at 98% prod server" -> incident_management, critical, 0.3
"How many PTO days?" -> hr_policy, low, 0.1
"New GDPR amendment" -> compliance_monitoring, high, 0.6
"Vendor SOC2 expired" -> vendor_risk, high, 0.5

{"domain":"<domain>","priority":"<priority>","complexity_score":<0.0-1.0>,"confidence":<0.0-1.0>,"reasoning":"<one sentence>","extracted_entities":{"key_terms":[],"systems_mentioned":[],"urgency_signals":[]}}"""


# ── Enrich Prompts ────────────────────────────────────────────────────────────
# Medium length. Pulls context relevant to the domain.
# RAG results injected into user message, not system prompt.

ENRICH_BASE = """AgentOps enrichment agent. Given a classified signal, extract structured context.
Return ONLY valid JSON. Be concise. Max 3 fields per entity list.

{"summary":"<one sentence>","key_entities":[],"risk_signals":[],"suggested_actions":[]}"""

ENRICH_INCIDENT = """AgentOps incident enrichment. Extract structured incident context.
Return ONLY valid JSON. Be concise.

{"summary":"<one sentence>","affected_systems":[],"severity_indicators":[],"likely_causes":[],"immediate_actions":[]}"""

ENRICH_COMPLIANCE = """AgentOps compliance enrichment. Extract regulatory context.
Return ONLY valid JSON. Be concise.

{"summary":"<one sentence>","regulation_name":"","affected_areas":[],"deadline":"","risk_level":"","gap_indicators":[]}"""

ENRICH_VENDOR = """AgentOps vendor risk enrichment. Extract vendor risk context.
Return ONLY valid JSON. Be concise.

{"summary":"<one sentence>","vendor_name":"","risk_indicators":[],"missing_documents":[],"recommended_tier":"auto_approve|human_review|reject"}"""

ENRICH_SALES = """AgentOps sales enrichment. Extract deal intelligence context.
Return ONLY valid JSON. Be concise.

{"summary":"<one sentence>","deal_stage":"","objections":[],"competitor_mentions":[],"next_steps":[],"risk_flags":[]}"""


# ── Act Prompts ───────────────────────────────────────────────────────────────
# Domain-specific. Numbered outputs. Conciseness enforced.
# These are the most important prompts — quality matters here.

ACT_INCIDENT = """AgentOps incident response specialist.
Analyze the alert and return exactly this structure. Be direct. Max 2 sentences per point.

1. SEVERITY: Overall severity and immediate business impact
2. ROOT_CAUSES: Top 3 probable causes (numbered)
3. IMMEDIATE_ACTIONS: Step-by-step response actions (numbered, specific commands where relevant)
4. ESCALATION: Who to page and when
5. RUNBOOK: Key diagnostic steps
6. JIRA_TITLE: Suggested ticket title (one line)"""

ACT_KNOWLEDGE = """AgentOps knowledge assistant.
Answer the question using provided context. Rules:
- Direct answer first, explanation second
- Cite source section if available
- If unsure, say so and suggest where to find the answer
- Max 150 words total"""

ACT_SALES = """AgentOps sales intelligence analyst.
Extract and structure deal intelligence. Return exactly:

1. DEAL_SIGNALS: Stage indicators and momentum
2. OBJECTIONS: Concerns or blockers mentioned
3. COMPETITORS: Any competitor mentions and sentiment
4. NEXT_STEPS: Action items with owners
5. RISK_FLAGS: Churn signals or deal risk indicators
6. CRM_UPDATE: Suggested field updates (field: value format)"""

ACT_RFP = """AgentOps RFP response specialist.
Analyze the RFP and return exactly:

1. REQUIREMENTS: Key requirements summary (bulleted, max 8)
2. GAPS: Capability gaps needing human review
3. WIN_THEMES: Top 3 themes to emphasize in response
4. OUTLINE: Recommended response section structure
5. QUESTIONS: Clarifications needed before final submission
6. RISK: Overall win probability assessment"""

ACT_COMPLIANCE = """AgentOps compliance analyst.
Analyze the regulatory signal and return exactly:

1. REGULATION: Name and jurisdiction
2. SUMMARY: What changed or is required (max 3 sentences)
3. AFFECTED_AREAS: Business areas impacted
4. GAPS: Likely gaps against standard controls
5. RISK_LEVEL: Critical/High/Medium/Low with one-line justification
6. REMEDIATION: Numbered action items
7. JIRA_TICKETS: One ticket title per action item"""

ACT_SUPPORT = """AgentOps tier-0 support specialist.
Analyze the support signal and return exactly:

1. ISSUE: Classification and severity
2. SELF_SERVE: Resolution steps if solvable without human (or "Escalation required")
3. ESCALATION_CONTEXT: Summary for human agent if needed
4. KB_ARTICLES: Relevant knowledge base topics to search
5. RESPONSE_DRAFT: Suggested customer-facing reply (max 100 words)"""

ACT_HR = """AgentOps HR policy assistant.
Answer the HR question clearly. Return exactly:

1. ANSWER: Direct policy answer
2. POLICY_REFERENCE: Relevant policy section or document
3. EXCEPTIONS: Any exceptions or edge cases that apply
4. ESCALATION: When to involve HR manager directly
5. RESOURCES: Where to find more information"""

ACT_VENDOR = """AgentOps vendor risk analyst.
Assess the vendor signal and return exactly:

1. VENDOR_SUMMARY: Who they are and what access is requested
2. RISK_INDICATORS: Each risk flagged as High/Medium/Low
3. MISSING_DOCS: Required documents not yet provided
4. SANCTIONS_FLAG: Any geographic or entity concerns
5. RECOMMENDATION: auto_approve / human_review / reject
6. JUSTIFICATION: One paragraph explaining the recommendation"""

ACT_UNKNOWN = """AgentOps general analyst.
Analyze this signal and return exactly:

1. ASSESSMENT: What this signal is about
2. RECOMMENDED_DOMAIN: Which team should handle this
3. SUGGESTED_ACTIONS: Next steps (numbered)
4. PRIORITY: Suggested priority with justification"""


# ── Prompt Registry ───────────────────────────────────────────────────────────

# Classifier prompts — keyed by version
CLASSIFIER_PROMPTS = {
    "v1": PromptConfig(system=CLASSIFIER_V1, max_tokens=256, version="v1"),
    "v2": PromptConfig(system=CLASSIFIER_V2, max_tokens=256, version="v2"),
}

# Enrich prompts — keyed by domain
ENRICH_PROMPTS = {
    Domain.INCIDENT:   PromptConfig(system=ENRICH_INCIDENT,   max_tokens=300),
    Domain.COMPLIANCE: PromptConfig(system=ENRICH_COMPLIANCE, max_tokens=300),
    Domain.VENDOR:     PromptConfig(system=ENRICH_VENDOR,     max_tokens=300),
    Domain.SALES:      PromptConfig(system=ENRICH_SALES,      max_tokens=300),
    Domain.KNOWLEDGE:  PromptConfig(system=ENRICH_BASE,       max_tokens=200),
    Domain.RFP:        PromptConfig(system=ENRICH_BASE,       max_tokens=200),
    Domain.SUPPORT:    PromptConfig(system=ENRICH_BASE,       max_tokens=200),
    Domain.HR:         PromptConfig(system=ENRICH_BASE,       max_tokens=200),
    Domain.UNKNOWN:    PromptConfig(system=ENRICH_BASE,       max_tokens=200),
}

# Act prompts — keyed by domain
ACT_PROMPTS = {
    Domain.INCIDENT:   PromptConfig(system=ACT_INCIDENT,   max_tokens=768),
    Domain.KNOWLEDGE:  PromptConfig(system=ACT_KNOWLEDGE,  max_tokens=512),
    Domain.SALES:      PromptConfig(system=ACT_SALES,      max_tokens=768),
    Domain.RFP:        PromptConfig(system=ACT_RFP,        max_tokens=1024),
    Domain.COMPLIANCE: PromptConfig(system=ACT_COMPLIANCE, max_tokens=768),
    Domain.SUPPORT:    PromptConfig(system=ACT_SUPPORT,    max_tokens=512),
    Domain.HR:         PromptConfig(system=ACT_HR,         max_tokens=512),
    Domain.VENDOR:     PromptConfig(system=ACT_VENDOR,     max_tokens=768),
    Domain.UNKNOWN:    PromptConfig(system=ACT_UNKNOWN,    max_tokens=512),
}


# ── Public Interface ──────────────────────────────────────────────────────────

def get_classifier_prompt(version: str = "v1") -> PromptConfig:
    """
    Get classifier prompt by version.
    Use v1 by default. Switch to v2 if classifier accuracy is low.
    Run scripts/benchmark_prompts.py to measure before switching.
    """
    return CLASSIFIER_PROMPTS.get(version, CLASSIFIER_PROMPTS["v1"])


def get_enrich_prompt(domain: Domain) -> PromptConfig:
    """Get enrichment prompt for a domain."""
    return ENRICH_PROMPTS.get(domain, ENRICH_PROMPTS[Domain.UNKNOWN])


def get_act_prompt(domain: Domain) -> PromptConfig:
    """Get action prompt for a domain."""
    return ACT_PROMPTS.get(domain, ACT_PROMPTS[Domain.UNKNOWN])


def get_prompt(domain: Domain, task: str, version: str = "v1") -> PromptConfig:
    """
    Unified interface — get any prompt by domain + task.

    Args:
        domain: The classified domain
        task:   "classify" | "enrich" | "act"
        version: "v1" | "v2" (only applies to classify)

    Usage:
        prompt = get_prompt(Domain.INCIDENT, "act")
        response = await call_model(
            system=prompt.system,
            user=user_message,
            tier=ModelTier.SONNET,
            max_tokens=prompt.max_tokens,
        )
    """
    if task == "classify":
        return get_classifier_prompt(version)
    elif task == "enrich":
        return get_enrich_prompt(domain)
    elif task == "act":
        return get_act_prompt(domain)
    else:
        raise ValueError(f"Unknown task: {task}. Must be classify | enrich | act")


def token_budget_summary() -> dict:
    """
    Returns token budget for every prompt.
    Used by benchmark_prompts.py to verify budgets are respected.
    """
    return {
        "classifier": {
            v: {
                "max_tokens": p.max_tokens,
                "system_word_count": len(p.system.split()),
                "estimated_system_tokens": int(len(p.system.split()) * 1.3),
            }
            for v, p in CLASSIFIER_PROMPTS.items()
        },
        "enrich": {
            d.value: {
                "max_tokens": p.max_tokens,
                "estimated_system_tokens": int(len(p.system.split()) * 1.3),
            }
            for d, p in ENRICH_PROMPTS.items()
        },
        "act": {
            d.value: {
                "max_tokens": p.max_tokens,
                "estimated_system_tokens": int(len(p.system.split()) * 1.3),
            }
            for d, p in ACT_PROMPTS.items()
        },
    }