terraform {
  required_version = ">= 1.9"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # The pdev platform owns this bucket; every project keeps its state under
  # projects/<name>/.
  backend "s3" {
    bucket       = "pdev-tfstate-277362198926"
    key          = "projects/writing/terraform.tfstate"
    region       = "us-west-1"
    use_lockfile = true
  }
}

provider "aws" {
  region              = var.region
  allowed_account_ids = ["277362198926"]

  default_tags {
    tags = {
      Project   = "writing"
      ManagedBy = "terraform"
    }
  }
}
