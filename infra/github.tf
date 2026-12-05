# GitHub Actions authenticates with the platform's OIDC provider.
#
#   plan role   pull requests and main; read-only plus this project's state lock
#   apply role  main only (release.yaml); this project's SSM parameters and
#               state, and running pdev-deploy-writing on the apps host
#
# Neither role can change IAM, EC2 or the deploy document; those are local
# applies with infra/scripts/tf.sh. Both get ReadOnlyAccess for convenience,
# minus explicit Denies on other stacks' state and every secret but writing's.

locals {
  tfstate_bucket   = "pdev-tfstate-277362198926"
  state_prefix_arn = "arn:aws:s3:::${local.tfstate_bucket}/projects/${local.name}"
  host_arn         = "arn:aws:ec2:${var.region}:${local.account_id}:instance/${local.host_id}"

  # Denies shared by both roles. A Deny with NotResource refuses the action on
  # everything except the listed ARNs, and beats any Allow (ReadOnlyAccess
  # included).
  ci_denies = [
    {
      # Object reads and writes anywhere but this project's state: no
      # platform/* state, no other projects/*, no app data in any bucket.
      Sid         = "DenyObjectsOutsideOwnState"
      Effect      = "Deny"
      Action      = ["s3:GetObject", "s3:GetObjectVersion", "s3:PutObject", "s3:DeleteObject", "s3:DeleteObjectVersion"]
      NotResource = ["${local.state_prefix_arn}/*"]
    },
    {
      # No secret values but writing's own (none for the platform master
      # secret pdev/platform/*, none for other projects).
      Sid         = "DenyOtherSecrets"
      Effect      = "Deny"
      Action      = ["secretsmanager:GetSecretValue", "secretsmanager:BatchGetSecretValue"]
      NotResource = ["arn:aws:secretsmanager:${var.region}:${local.account_id}:secret:pdev/${local.name}/*"]
    },
  ]
}

data "aws_iam_policy_document" "github_plan_assume" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [local.oidc_arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values = flatten([
        for prefix in var.github_subject_prefixes : ["${prefix}:pull_request", "${prefix}:ref:refs/heads/main"]
      ])
    }
  }
}

data "aws_iam_policy_document" "github_apply_assume" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [local.oidc_arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = [for prefix in var.github_subject_prefixes : "${prefix}:ref:refs/heads/main"]
    }
  }
}

resource "aws_iam_role" "github_plan" {
  name                 = "${local.name}-github-plan"
  assume_role_policy   = data.aws_iam_policy_document.github_plan_assume.json
  max_session_duration = 3600
}

resource "aws_iam_role_policy_attachment" "github_plan_readonly" {
  role       = aws_iam_role.github_plan.name
  policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
}

resource "aws_iam_role_policy" "github_plan_state" {
  name = "state-lock"
  role = aws_iam_role.github_plan.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat([{
      Effect   = "Allow"
      Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
      Resource = "${local.state_prefix_arn}/*.tflock"
    }], local.ci_denies)
  })
}

resource "aws_iam_role" "github_apply" {
  name               = "${local.name}-github-apply"
  assume_role_policy = data.aws_iam_policy_document.github_apply_assume.json
}

resource "aws_iam_role_policy_attachment" "github_apply_readonly" {
  role       = aws_iam_role.github_apply.name
  policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
}

resource "aws_iam_role_policy" "github_apply" {
  name = "apply-and-deploy"
  role = aws_iam_role.github_apply.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat([
      {
        Sid      = "State"
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource = "${local.state_prefix_arn}/*"
      },
      {
        Sid      = "OwnParameters"
        Effect   = "Allow"
        Action   = ["ssm:PutParameter", "ssm:DeleteParameter", "ssm:AddTagsToResource", "ssm:RemoveTagsFromResource"]
        Resource = "arn:aws:ssm:${var.region}:${local.account_id}:parameter/pdev/projects/${local.name}/*"
      },
      {
        # Exactly this document on exactly the apps host.
        Sid      = "DeployCommand"
        Effect   = "Allow"
        Action   = ["ssm:SendCommand"]
        Resource = [local.host_arn, aws_ssm_document.deploy.arn]
      },
      {
        Sid      = "DeployResult"
        Effect   = "Allow"
        Action   = ["ssm:GetCommandInvocation", "ssm:ListCommandInvocations", "ssm:ListCommands"]
        Resource = "*"
      },
    ], local.ci_denies)
  })
}
