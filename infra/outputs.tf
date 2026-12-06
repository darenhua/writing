output "mcp_url" {
  value = "${local.base_url}/mcp"
}

output "health_url" {
  value = "${local.base_url}/health"
}

output "dashboard_url" {
  value = "${local.dashboard_url}/"
}

output "web_url" {
  value = "${local.web_url}/"
}

output "deploy_document" {
  value = aws_ssm_document.deploy.name
}

output "github_plan_role_arn" {
  value = aws_iam_role.github_plan.arn
}

output "github_apply_role_arn" {
  value = aws_iam_role.github_apply.arn
}
