# ==========================================
# SOCIAL MEDIA CALENDAR
#
# Posts the social media team writes, main leads review and the team then
# publishes. One Lambda behind /social/{proxy+}, the same greedy-proxy shape as
# builder-center.tf. Phase 1: the team posts by hand and marks it here.
# ==========================================

# ------------------------------------------
# DYNAMODB
# ------------------------------------------
resource "aws_dynamodb_table" "social_posts" {
  name         = "${var.project_name}-social-posts"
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
    name = "updatedAt"
    type = "S"
  }

  attribute {
    name = "month"
    type = "S"
  }

  attribute {
    name = "scheduledAt"
    type = "S"
  }

  # Everything not published yet: the review list and undated ideas.
  global_secondary_index {
    name            = "status-index"
    hash_key        = "status"
    range_key       = "updatedAt"
    projection_type = "ALL"
  }

  # One calendar month (Indian time). Undated posts are not in it.
  global_secondary_index {
    name            = "month-index"
    hash_key        = "month"
    range_key       = "scheduledAt"
    projection_type = "ALL"
  }

  point_in_time_recovery {
    enabled = true
  }

  deletion_protection_enabled = true

  tags = {
    Name = "${var.project_name}-social-posts-table"
  }
}

# ------------------------------------------
# IAM
# ------------------------------------------
# The Lambdas share one role, which can already read users and send email.
resource "aws_iam_role_policy" "lambda_social" {
  name = "${var.project_name}-lambda-social-policy"
  role = aws_iam_role.lambda_execution.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "dynamodb:PutItem",
          "dynamodb:GetItem",
          "dynamodb:DeleteItem",
          "dynamodb:Query",
        ]
        Resource = [
          aws_dynamodb_table.social_posts.arn,
          "${aws_dynamodb_table.social_posts.arn}/index/*",
        ]
      },
      {
        # The Rewrite button.
        Effect   = "Allow"
        Action   = "lambda:InvokeFunction"
        Resource = aws_lambda_function.social_agent.arn
      },
    ]
  })
}

# ------------------------------------------
# LAMBDA
# ------------------------------------------
data "archive_file" "social_crud" {
  type        = "zip"
  source_dir  = "${path.module}/lambda/social-crud"
  output_path = "${path.module}/lambda/social-crud.zip"
  excludes    = ["node_modules", "*.zip", "index.test.js"]
}

resource "aws_lambda_function" "social_crud" {
  filename         = data.archive_file.social_crud.output_path
  function_name    = "${var.project_name}-social-crud"
  role             = aws_iam_role.lambda_execution.arn
  handler          = "index.handler"
  source_code_hash = data.archive_file.social_crud.output_base64sha256
  runtime          = "nodejs20.x"
  timeout          = 30
  memory_size      = 256

  environment {
    variables = {
      SOCIAL_POSTS_TABLE_NAME = aws_dynamodb_table.social_posts.name
      # Writes drafts and rewrites (social-agent.tf)
      SOCIAL_AGENT_FUNCTION_NAME = aws_lambda_function.social_agent.function_name
      USERS_TABLE_NAME           = aws_dynamodb_table.users.name
      ADMIN_EMAILS               = var.admin_emails
      SES_FROM_EMAIL             = "info@awsugmdu.in"
      APP_URL                    = "https://www.awsugmdu.in"
      # Every route verifies the sign-in token's signature, not just reads it.
      COGNITO_USER_POOL_ID = aws_cognito_user_pool.user_pool.id
      COGNITO_CLIENT_ID    = aws_cognito_user_pool_client.web_client.id
    }
  }

  tags = {
    Name = "${var.project_name}-social-crud"
  }
}

resource "aws_cloudwatch_log_group" "social_crud_logs" {
  name              = "/aws/lambda/${aws_lambda_function.social_crud.function_name}"
  retention_in_days = 14
}

# ------------------------------------------
# API GATEWAY: /social/{proxy+}
# ------------------------------------------
resource "aws_api_gateway_resource" "social" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_rest_api.api.root_resource_id
  path_part   = "social"
}

resource "aws_api_gateway_resource" "social_proxy" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.social.id
  path_part   = "{proxy+}"
}

# Authorization stays NONE at the gateway: the Lambda verifies the Cognito ID
# token itself and rejects anyone who is not a lead or on the team.
resource "aws_api_gateway_method" "social_proxy_any" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.social_proxy.id
  http_method   = "ANY"
  authorization = "NONE"

  request_parameters = {
    "method.request.path.proxy" = true
  }
}

resource "aws_api_gateway_integration" "social_proxy_any_lambda" {
  rest_api_id             = aws_api_gateway_rest_api.api.id
  resource_id             = aws_api_gateway_resource.social_proxy.id
  http_method             = aws_api_gateway_method.social_proxy_any.http_method
  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.social_crud.invoke_arn
}

resource "aws_lambda_permission" "apigw_social" {
  statement_id  = "AllowAPIGatewayInvokeSocial"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.social_crud.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_api_gateway_rest_api.api.execution_arn}/*/*"
}
