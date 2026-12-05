variable "region" {
  description = "AWS region of the pdev platform."
  type        = string
  default     = "us-west-1"
}

variable "github_repository" {
  description = "GitHub repository that plans, applies and deploys this project."
  type        = string
  default     = "darenhua/writing"
}

variable "github_subject_prefixes" {
  description = "OIDC sub prefixes of the repository. The repo uses GitHub's immutable subject format (owner@id/repo@id); the name form is kept in case that is turned off."
  type        = list(string)
  default     = ["repo:darenhua@59425042/writing@1485039781", "repo:darenhua/writing"]
}

variable "port_base" {
  description = "First of this project's ten loopback ports on the shared apps host (writing: 3000-3009). Must not overlap another project's block."
  type        = number
  default     = 3000
}
