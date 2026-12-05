variable "region" {
  description = "AWS region of the pdev platform."
  type        = string
  default     = "us-west-1"
}

variable "github_repository" {
  description = "GitHub repository that plans, applies and deploys this stack."
  type        = string
  default     = "darenhua/writing"
}

variable "instance_type" {
  description = "EC2 instance type of the host (arm64)."
  type        = string
  default     = "t4g.small"
}

variable "mcp_allowed_origins" {
  description = "Browser origins allowed to call /mcp. Requests without an Origin header (server-side MCP clients) are always allowed."
  type        = list(string)
  default     = ["https://claude.ai", "https://claude.com"]
}

variable "github_subject_prefixes" {
  description = "OIDC sub prefixes of the repository. The repo uses GitHub's immutable subject format (owner@id/repo@id); the name form is kept in case that is turned off."
  type        = list(string)
  default     = ["repo:darenhua@59425042/writing@1485039781", "repo:darenhua/writing"]
}
