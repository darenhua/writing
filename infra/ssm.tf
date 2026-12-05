# Discovery records read by the pdev status dashboard. Keep these names and
# shapes stable.

resource "aws_ssm_parameter" "servers" {
  name = "/pdev/projects/${local.name}/servers"
  type = "String"
  value = jsonencode([{
    name   = "mcp"
    url    = "${local.base_url}/mcp"
    health = "${local.base_url}/health"
  }])
}

resource "aws_ssm_parameter" "database" {
  name = "/pdev/projects/${local.name}/database"
  type = "String"
  value = jsonencode({
    dbname = local.name
    role   = local.name
    secret = "pdev/${local.name}/database"
  })
}

resource "aws_ssm_parameter" "s3" {
  name = "/pdev/projects/${local.name}/s3"
  type = "String"
  value = jsonencode({
    bucket = local.apps_bucket
    prefix = "${local.name}/main/"
  })
}

resource "aws_ssm_parameter" "host" {
  name = "/pdev/projects/${local.name}/host"
  type = "String"
  value = jsonencode({
    instance_id = aws_instance.host.id
    public_ip   = aws_eip.host.public_ip
    hostname    = local.hostname
  })
}
