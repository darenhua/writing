# The only thing CI can run on the shared host: deploy-app for this project.
# GitHub Actions may send this document to the apps host and nothing else, and
# cannot edit it (see github.tf), so it cannot run other commands as root on a
# host other projects share.
resource "aws_ssm_document" "deploy" {
  name            = "pdev-deploy-${local.name}"
  document_type   = "Command"
  document_format = "JSON"
  content = jsonencode({
    schemaVersion = "2.2"
    description   = "Deploy ${local.name} on the shared pdev apps host: deploy-app ${local.name} <ref>"
    parameters = {
      ref = {
        type           = "String"
        description    = "Commit SHA or branch of ${var.github_repository}"
        allowedPattern = "^[A-Za-z0-9._/-]{1,100}$"
      }
    }
    mainSteps = [{
      action = "aws:runShellScript"
      name   = "deploy"
      inputs = {
        timeoutSeconds = "1500"
        runCommand     = ["/usr/local/bin/deploy-app ${local.name} '{{ ref }}'"]
      }
    }]
  })
}
