# Discovery records read by the pdev status dashboard, and (host) by the
# apps host itself: `pdev-app sync-registry` registers every project that
# publishes port_base here. Keep these names and shapes stable.

resource "aws_ssm_parameter" "servers" {
  name = "/pdev/projects/${local.name}/servers"
  type = "String"
  value = jsonencode([
    {
      name   = "mcp"
      url    = "${local.base_url}/mcp"
      health = "${local.base_url}/health"
    },
    {
      # Mastra Studio, public (no login); POSTs only from its own origin.
      name   = "dashboard"
      url    = "${local.dashboard_url}/"
      health = "${local.dashboard_url}/health"
    },
    {
      # The user dashboard (static frontend); /api/* on this host reaches the backend (the mcp server).
      name   = "web"
      url    = "${local.web_url}/"
      health = "${local.web_url}/health"
    },
  ])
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
    instance_id     = local.host_id
    public_ip       = local.host_ip
    hostname        = local.hostname
    port_base       = var.port_base
    ports           = "${var.port_base}-${var.port_base + 9}"
    repo_url        = "https://github.com/${var.github_repository}.git"
    deploy_document = aws_ssm_document.deploy.name
  })
}
