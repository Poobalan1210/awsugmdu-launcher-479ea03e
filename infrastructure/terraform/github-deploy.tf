# ==========================================
# Lets GitHub Actions deploy without stored AWS keys (.github/workflows/deploy.yml)
#
# GitHub proves which repository and environment a job runs for, and AWS gives
# it a short-lived session. Two roles:
#
#   plan    any job on the main branch. Reads only, plus the state lock.
#   deploy  only jobs in this environment, which GitHub holds for approval.
#
# Off until github_repository is set. The deploy role can create roles for the
# functions, so treat approving a deploy as you would an admin sign-in, and
# require a reviewer on the GitHub environment.
# ==========================================
variable "github_repository" {
  description = "GitHub repository that may deploy, as owner/name. Empty turns this off."
  type        = string
  default     = ""
}

variable "github_environment" {
  description = "GitHub environment whose approved jobs may deploy here"
  type        = string
  default     = "production"
}

variable "state_bucket" {
  description = "Terraform state bucket, as in backend/<environment>.hcl"
  type        = string
  default     = ""
}

variable "state_lock_table" {
  description = "Terraform state lock table, as in backend/<environment>.hcl"
  type        = string
  default     = "awsug-terraform-lock"
}

locals {
  github = var.github_repository == "" ? {} : {
    plan   = ["repo:${var.github_repository}:ref:refs/heads/main"]
    deploy = ["repo:${var.github_repository}:environment:${var.github_environment}"]
  }
  github_on = length(local.github) > 0 ? 1 : 0
}

resource "aws_iam_openid_connect_provider" "github" {
  count          = local.github_on
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

resource "aws_iam_role" "github" {
  for_each             = local.github
  name                 = "${var.project_name}-github-${each.key}"
  max_session_duration = 3600

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = aws_iam_openid_connect_provider.github[0].arn }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = {
          "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
          "token.actions.githubusercontent.com:sub" = each.value
        }
      }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "github" {
  for_each   = local.github
  role       = aws_iam_role.github[each.key].name
  policy_arn = each.key == "plan" ? "arn:aws:iam::aws:policy/ReadOnlyAccess" : "arn:aws:iam::aws:policy/PowerUserAccess"
}

resource "aws_iam_role_policy" "github_plan" {
  count = local.github_on
  name  = "state"
  role  = aws_iam_role.github["plan"].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:ListBucket"]
        Resource = ["arn:aws:s3:::${var.state_bucket}", "arn:aws:s3:::${var.state_bucket}/*"]
      },
      {
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem"]
        Resource = "arn:aws:dynamodb:${data.aws_region.current.name}:${data.aws_caller_identity.current.account_id}:table/${var.state_lock_table}"
      },
    ]
  })
}

# PowerUserAccess leaves out IAM. This adds the project's own roles only.
resource "aws_iam_role_policy" "github_deploy" {
  count = local.github_on
  name  = "roles"
  role  = aws_iam_role.github["deploy"].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["iam:Get*", "iam:List*"]
        Resource = "*"
      },
      {
        Effect = "Allow"
        Action = [
          "iam:CreateRole", "iam:DeleteRole", "iam:TagRole", "iam:UntagRole", "iam:UpdateRole", "iam:UpdateAssumeRolePolicy",
          "iam:PutRolePolicy", "iam:DeleteRolePolicy", "iam:AttachRolePolicy", "iam:DetachRolePolicy", "iam:PassRole",
        ]
        Resource = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/${var.project_name}-*"
      },
      {
        # Its own access and the plan role's can only be changed by hand.
        Effect    = "Deny"
        NotAction = ["iam:Get*", "iam:List*"]
        Resource = [
          "arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/${var.project_name}-github-*",
          aws_iam_openid_connect_provider.github[0].arn,
        ]
      },
    ]
  })
}

output "github_plan_role_arn" {
  description = "AWS_PLAN_ROLE_ARN in GitHub"
  value       = try(aws_iam_role.github["plan"].arn, null)
}

output "github_deploy_role_arn" {
  description = "AWS_DEPLOY_ROLE_ARN in GitHub"
  value       = try(aws_iam_role.github["deploy"].arn, null)
}
