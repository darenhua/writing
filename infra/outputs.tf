output "mcp_url" {
  value = "${local.base_url}/mcp"
}

output "health_url" {
  value = "${local.base_url}/health"
}

output "instance_id" {
  value = aws_instance.host.id
}

output "public_ip" {
  value = aws_eip.host.public_ip
}

output "github_plan_role_arn" {
  value = aws_iam_role.github_plan.arn
}

output "github_apply_role_arn" {
  value = aws_iam_role.github_apply.arn
}
