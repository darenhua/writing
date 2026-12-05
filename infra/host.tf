# One small public host: Caddy terminates TLS on 80/443 and proxies to the
# app on 127.0.0.1:3000. No SSH; operators use SSM Session Manager.

data "aws_ssm_parameter" "ubuntu_ami" {
  name = "/aws/service/canonical/ubuntu/server/24.04/stable/current/arm64/hvm/ebs-gp3/ami-id"
}

resource "aws_security_group" "host" {
  name        = "${local.name}-host"
  description = "writing host: HTTP and HTTPS in, all out"
  vpc_id      = local.vpc_id
  tags        = { Name = "${local.name}-host" }
}

resource "aws_vpc_security_group_ingress_rule" "host_web" {
  for_each = {
    http4  = { port = 80, cidr_ipv4 = "0.0.0.0/0", cidr_ipv6 = null }
    https4 = { port = 443, cidr_ipv4 = "0.0.0.0/0", cidr_ipv6 = null }
    http6  = { port = 80, cidr_ipv4 = null, cidr_ipv6 = "::/0" }
    https6 = { port = 443, cidr_ipv4 = null, cidr_ipv6 = "::/0" }
  }
  security_group_id = aws_security_group.host.id
  ip_protocol       = "tcp"
  from_port         = each.value.port
  to_port           = each.value.port
  cidr_ipv4         = each.value.cidr_ipv4
  cidr_ipv6         = each.value.cidr_ipv6
  description       = "public ${each.key}"
}

resource "aws_vpc_security_group_egress_rule" "host_all" {
  for_each = {
    v4 = { cidr_ipv4 = "0.0.0.0/0", cidr_ipv6 = null }
    v6 = { cidr_ipv4 = null, cidr_ipv6 = "::/0" }
  }
  security_group_id = aws_security_group.host.id
  ip_protocol       = "-1"
  cidr_ipv4         = each.value.cidr_ipv4
  cidr_ipv6         = each.value.cidr_ipv6
}

# Lets the host reach the shared platform Postgres. The rule lives in this
# stack's state, on the platform's security group.
resource "aws_vpc_security_group_ingress_rule" "rds_from_host" {
  security_group_id            = local.rds_sg_id
  referenced_security_group_id = aws_security_group.host.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
  description                  = "Postgres from the writing host"
}

data "aws_iam_policy_document" "host_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "host" {
  name               = "${local.name}-host"
  assume_role_policy = data.aws_iam_policy_document.host_assume.json
}

resource "aws_iam_role_policy_attachment" "host_ssm" {
  role       = aws_iam_role.host.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_role_policy" "host" {
  name = "app"
  role = aws_iam_role.host.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "ReadOwnSecrets"
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"]
        Resource = "arn:aws:secretsmanager:${var.region}:${local.account_id}:secret:pdev/${local.name}/*"
      },
      {
        Sid      = "ReadWriteOwnPrefix"
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource = "arn:aws:s3:::${local.apps_bucket}/${local.name}/*"
      },
      {
        Sid      = "ListOwnPrefix"
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = "arn:aws:s3:::${local.apps_bucket}"
        Condition = {
          StringLike = { "s3:prefix" = ["${local.name}/*", "${local.name}/"] }
        }
      },
    ]
  })
}

resource "aws_iam_instance_profile" "host" {
  name = "${local.name}-host"
  role = aws_iam_role.host.name
}

# Standalone, so user_data can template the hostname from the address before
# the instance exists.
resource "aws_eip" "host" {
  domain = "vpc"
  tags   = { Name = "${local.name}-host" }
}

resource "aws_instance" "host" {
  ami                    = data.aws_ssm_parameter.ubuntu_ami.insecure_value
  instance_type          = var.instance_type
  subnet_id              = local.subnet_ids[0]
  vpc_security_group_ids = [aws_security_group.host.id]
  iam_instance_profile   = aws_iam_instance_profile.host.name

  metadata_options {
    http_tokens                 = "required"
    http_endpoint               = "enabled"
    http_put_response_hop_limit = 1
  }

  root_block_device {
    volume_type = "gp3"
    volume_size = 20
    encrypted   = true
  }

  user_data = templatefile("${path.module}/host/user_data.sh.tftpl", {
    hostname        = local.hostname
    allowed_origins = var.mcp_allowed_origins
    repo_url        = "https://github.com/${var.github_repository}.git"
    region          = var.region
    deploy_script   = file("${path.module}/host/deploy-writing.sh")
  })

  tags = { Name = "${local.name}-host" }

  lifecycle {
    # A new Ubuntu AMI or an edited bootstrap must not replace or reboot the
    # host from a routine apply. Re-provision deliberately:
    #   ./scripts/tf.sh apply -replace=aws_instance.host
    # The deploy script and Caddyfile can also be re-run in place over SSM.
    ignore_changes = [ami, user_data]
  }
}

resource "aws_eip_association" "host" {
  instance_id   = aws_instance.host.id
  allocation_id = aws_eip.host.id
}
