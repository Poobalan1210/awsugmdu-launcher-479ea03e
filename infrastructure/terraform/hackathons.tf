# ==========================================
# HACKATHONS
# Standalone recurring program: teams, mentors, resources and submissions.
# Optionally linked to a sprint (hackathon.sprintId) and to meetups
# (meetup.hackathonId + the 'hackathon' meetup type).
#
# One Lambda behind /hackathons/{proxy+} (routes internally, handles its own
# CORS) following the same shape as kironomics.tf, plus three DynamoDB tables.
# ==========================================

variable "kit_github_token" {
  description = "Read-only GitHub token for hackathon starter kits kept in private repos (fine-grained, Contents: Read-only on the kit repos only). Kit downloads stay off until this is set. Keep it in terraform.tfvars (gitignored) or set TF_VAR_kit_github_token, otherwise a deploy without it clears the token."
  type        = string
  default     = ""
  sensitive   = true
}

variable "decider_platform_token" {
  description = "Decider Cloud platform token. Lets the hackathons Lambda create one Decider Cloud user per hackathon team and issue its API key. Team API keys stay off until this is set. Keep it in terraform.tfvars (gitignored) or set TF_VAR_decider_platform_token, otherwise a deploy without it clears the token."
  type        = string
  default     = ""
  sensitive   = true
}

variable "decider_api_url" {
  description = "Base URL of the Decider Cloud API that issues team API keys."
  type        = string
  default     = "https://da25tnxy06gjk.cloudfront.net"
}

# ------------------------------------------
# DYNAMODB TABLES
#
# Teams and submissions are separate tables rather than nested arrays on the
# hackathon item. Sprint already nests sessions/submissions/registeredUsers in a
# single item and is bounded by the 400KB per-item limit; hackathons avoid
# inheriting that ceiling.
# ------------------------------------------

resource "aws_dynamodb_table" "hackathons" {
  name         = "${var.project_name}-hackathons"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }

  attribute {
    name = "status"
    type = "S"
  }

  attribute {
    name = "sprintId"
    type = "S"
  }

  global_secondary_index {
    name            = "status-index"
    hash_key        = "status"
    projection_type = "ALL"
  }

  # Resolves "which hackathons belong to this sprint" for the sprint page
  # cross-link, mirroring the meetups table's sprintId-index.
  global_secondary_index {
    name            = "sprintId-index"
    hash_key        = "sprintId"
    projection_type = "ALL"
  }

  point_in_time_recovery {
    enabled = true
  }

  tags = {
    Name = "${var.project_name}-hackathons-table"
  }
}

resource "aws_dynamodb_table" "hackathon_teams" {
  name         = "${var.project_name}-hackathon-teams"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }

  attribute {
    name = "hackathonId"
    type = "S"
  }

  attribute {
    name = "joinCode"
    type = "S"
  }

  global_secondary_index {
    name            = "hackathonId-index"
    hash_key        = "hackathonId"
    projection_type = "ALL"
  }

  # Lets a builder join by share code without scanning the table.
  global_secondary_index {
    name            = "joinCode-index"
    hash_key        = "joinCode"
    projection_type = "ALL"
  }

  point_in_time_recovery {
    enabled = true
  }

  tags = {
    Name = "${var.project_name}-hackathon-teams-table"
  }
}

resource "aws_dynamodb_table" "hackathon_submissions" {
  name         = "${var.project_name}-hackathon-submissions"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }

  attribute {
    name = "hackathonId"
    type = "S"
  }

  attribute {
    name = "teamId"
    type = "S"
  }

  global_secondary_index {
    name            = "hackathonId-index"
    hash_key        = "hackathonId"
    projection_type = "ALL"
  }

  global_secondary_index {
    name            = "teamId-index"
    hash_key        = "teamId"
    projection_type = "ALL"
  }

  point_in_time_recovery {
    enabled = true
  }

  tags = {
    Name = "${var.project_name}-hackathon-submissions-table"
  }
}

# One item per team: the team's Decider Cloud API key. Kept out of the teams
# table so no team response can carry a key by accident; only the api-key route
# reads it.
resource "aws_dynamodb_table" "hackathon_api_keys" {
  name         = "${var.project_name}-hackathon-api-keys"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "teamId"

  attribute {
    name = "teamId"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }

  tags = {
    Name = "${var.project_name}-hackathon-api-keys-table"
  }
}

# ------------------------------------------
# LAMBDA FUNCTION
# ------------------------------------------
data "archive_file" "hackathons_crud" {
  type        = "zip"
  source_dir  = "${path.module}/lambda/hackathons-crud"
  output_path = "${path.module}/lambda/hackathons-crud.zip"
  excludes    = ["*.zip"]
}

resource "aws_lambda_function" "hackathons_crud" {
  filename         = data.archive_file.hackathons_crud.output_path
  function_name    = "${var.project_name}-hackathons-crud"
  role             = aws_iam_role.lambda["hackathons-crud"].arn
  handler          = "index.handler"
  source_code_hash = data.archive_file.hackathons_crud.output_base64sha256
  runtime          = local.node_runtime
  publish          = true
  timeout          = 30
  # A kit download holds GitHub's archive, the renamed copy and the base64
  # response in memory at once, about 25 MB more than other requests. At the
  # default 128 MB this function already peaks around 115 MB.
  memory_size = local.api_memory

  environment {
    variables = merge(local.lambda_env["hackathons-crud"], {
      SES_FROM_EMAIL         = var.email_from
      APP_URL                = var.app_url
      KIT_GITHUB_TOKEN       = var.kit_github_token
      DECIDER_API_URL        = var.decider_api_url
      DECIDER_PLATFORM_TOKEN = var.decider_platform_token
    })
  }

  tags = {
    Name = "${var.project_name}-hackathons-crud"
  }

  depends_on = [aws_iam_role_policy.lambda]
}

resource "aws_cloudwatch_log_group" "hackathons_crud_logs" {
  name              = "/aws/lambda/${aws_lambda_function.hackathons_crud.function_name}"
  retention_in_days = 14
}

# ------------------------------------------
# API GATEWAY: /hackathons and /hackathons/{proxy+}
# A single greedy proxy sends every /hackathons/* request (any method, including
# OPTIONS) to the Lambda, which routes and handles CORS itself.
# ------------------------------------------
resource "aws_api_gateway_resource" "hackathons" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_rest_api.api.root_resource_id
  path_part   = "hackathons"
}

resource "aws_api_gateway_resource" "hackathons_proxy" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.hackathons.id
  path_part   = "{proxy+}"
}

resource "aws_api_gateway_method" "hackathons_any" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.hackathons.id
  http_method   = "ANY"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "hackathons_proxy_any" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.hackathons_proxy.id
  http_method   = "ANY"
  authorization = "NONE"

  request_parameters = {
    "method.request.path.proxy" = true
  }
}

resource "aws_api_gateway_integration" "hackathons_any_lambda" {
  rest_api_id             = aws_api_gateway_rest_api.api.id
  resource_id             = aws_api_gateway_resource.hackathons.id
  http_method             = aws_api_gateway_method.hackathons_any.http_method
  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["hackathons-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "hackathons_proxy_any_lambda" {
  rest_api_id             = aws_api_gateway_rest_api.api.id
  resource_id             = aws_api_gateway_resource.hackathons_proxy.id
  http_method             = aws_api_gateway_method.hackathons_proxy_any.http_method
  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["hackathons-crud"].invoke_arn
}

resource "aws_lambda_permission" "apigw_hackathons" {
  statement_id  = "AllowAPIGatewayInvokeHackathons"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.hackathons_crud.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_api_gateway_rest_api.api.execution_arn}/*/*"
}

# ------------------------------------------
# OUTPUTS
# ------------------------------------------
output "lambda_hackathons_crud_arn" {
  value       = aws_lambda_function.hackathons_crud.arn
  description = "ARN of the Hackathons CRUD Lambda function"
}

output "hackathons_table_name" {
  value       = aws_dynamodb_table.hackathons.name
  description = "Name of the Hackathons DynamoDB table"
}

output "hackathon_teams_table_name" {
  value       = aws_dynamodb_table.hackathon_teams.name
  description = "Name of the Hackathon Teams DynamoDB table"
}

output "hackathon_submissions_table_name" {
  value       = aws_dynamodb_table.hackathon_submissions.name
  description = "Name of the Hackathon Submissions DynamoDB table"
}
