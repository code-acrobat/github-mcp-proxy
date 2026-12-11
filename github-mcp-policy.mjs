// Policy tier: every decision that needs a forge lookup; fails closed.
const SCOPES = new Set(["own", "any", "none"])
const CREATE_TOOLS = new Set(["create_pull_request"])
const CHANGE_TOOLS = new Set([
  "update_pull_request",
  "update_pull_request_branch",
  "merge_pull_request",
  "request_copilot_review",
  "issue_write",
])
const COMMENT_TOOLS = new Set([
  "add_issue_comment",
  "update_issue_comment",
  "add_reply_to_pull_request_comment",
  "pull_request_review_write",
  "add_comment_to_pending_review",
])
// Pull request comments and issue updates arrive through the issue API, whose numbers also address plain issues.
const ISSUE_ADDRESSED = new Set(["add_issue_comment", "update_issue_comment", "issue_write"])
const GUARDED = new Set([...CREATE_TOOLS, ...CHANGE_TOOLS, ...COMMENT_TOOLS])

export function policyConfig(env = process.env) {
  const scope = (name) => {
    const raw = String(env[name] ?? "").trim().toLowerCase()
    if (!raw) return "any"
    if (!SCOPES.has(raw)) throw new Error(`${name}=${raw} — use own, any or none`)
    return raw
  }
  return { writes: scope("GITHUB_MCP_PR_WRITES"), comments: scope("GITHUB_MCP_PR_COMMENTS") }
}

export function createPolicy({
  config = policyConfig(),
  token,
  fetchImpl = fetch,
  api = process.env.GITHUB_MCP_API || "https://api.github.com",
} = {}) {
  const active = config.writes !== "any" || config.comments !== "any"
  let identity = null

  const get = async (path) => {
    const r = await fetchImpl(`${api}${path}`, {
      headers: {
        authorization: `Bearer ${token()}`,
        accept: "application/vnd.github+json",
        "user-agent": "github-mcp-proxy",
      },
      signal: AbortSignal.timeout(8000),
    })
    if (!r.ok) throw new Error(`${path} lookup failed (HTTP ${r.status})`)
    return r.json()
  }
  const login = async () => {
    identity ??= get("/user")
      .then((j) => {
        if (!j?.login) throw new Error("identity lookup returned no login")
        return String(j.login).toLowerCase()
      })
      .catch((e) => {
        identity = null
        throw e
      })
    return identity
  }
  const subject = async (owner, repo, number, viaIssue) => {
    const kind = viaIssue ? "issues" : "pulls"
    const j = await get(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${kind}/${number}`)
    const author = String(j?.user?.login ?? "").toLowerCase()
    if (!author) throw new Error(`${kind} lookup returned no author`)
    return { author, pull_request: viaIssue ? Boolean(j.pull_request) : true }
  }
  // A comment id names the pull request authoritatively; the number on the call may be absent or a decoy.
  const commentNumber = async (owner, repo, id, kind) => {
    if (!Number.isInteger(id)) throw new Error("comment id is not a number")
    const j = await get(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${kind}/comments/${id}`)
    const url = String((kind === "pulls" ? j?.pull_request_url : j?.issue_url) ?? "")
    const number = Number(url.split("/").pop())
    if (!Number.isInteger(number)) throw new Error(`${kind} comment ${id} names no pull request`)
    return number
  }

  async function decide(call) {
    const name = call?.params?.name
    if (!active || !GUARDED.has(name)) return null
    const args = call?.params?.arguments ?? {}
    const knob = COMMENT_TOOLS.has(name) ? "comments" : "writes"
    const setting = `GITHUB_MCP_PR_${knob.toUpperCase()}`
    const scope = config[knob]
    if (scope === "none") return `${setting}=none refuses ${name}`
    if (scope === "any" || CREATE_TOOLS.has(name)) return null
    // only issue_write's create path names no existing issue; any other shape must resolve one
    if (name === "issue_write" && args.method === "create" && args.issue_number == null) return null
    const { owner, repo } = args
    if (typeof owner !== "string" || typeof repo !== "string") return `${name} needs owner/repo while ${setting}=own`
    try {
      const commentId = args.commentId ?? args.comment_id
      const given = args.pullNumber ?? args.issue_number
      const number =
        commentId != null
          ? await commentNumber(owner, repo, commentId, args.commentId != null ? "pulls" : "issues")
          : Number.isInteger(given)
            ? given
            : null
      if (!Number.isInteger(number)) return `${name} names no pull request while ${setting}=own`
      const [me, target] = await Promise.all([
        login(),
        subject(owner, repo, number, ISSUE_ADDRESSED.has(name)),
      ])
      if (!target.pull_request) return null
      if (target.author !== me)
        return `${owner}/${repo}#${number} was created by ${target.author}, not by ${me} (${setting}=own)`
      return null
    } catch (e) {
      return `${name} on ${owner}/${repo}: ${e.message}`
    }
  }

  function coverage(live) {
    const have = new Set(live)
    return { stale: [...GUARDED].filter((t) => !have.has(t)).sort() }
  }

  return { active, label: `writes=${config.writes},comments=${config.comments}`, decide, coverage }
}
