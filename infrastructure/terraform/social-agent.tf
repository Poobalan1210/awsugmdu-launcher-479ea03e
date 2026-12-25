# ==========================================
# SOCIAL DRAFTING AGENT
#
# When an event is saved with a social media plan, drafts each post in the plan
# into the social calendar (social.tf) for a person to review. It never publishes.
# Triggered by the meetups table's stream, and by the calendar's Rewrite button.
# ==========================================

variable "social_agent_model_id" {
  description = "Bedrock model that writes the posts. Billed as Amazon Bedrock."
  type        = string
  default     = "amazon.ergo-1.0"
}

data "archive_file" "social_agent" {
  type        = "zip"
  output_path = "${path.module}/lambda/social-agent.zip"

  # The agent uses the calendar's own rules, so both folders go in as they are.
  dynamic "source" {
    for_each = toset(concat(
      ["social-agent/agent.js", "social-agent/facts.js", "social-agent/draft.js"],
      [for f in fileset("${path.module}/lambda", "social-agent/knowledge/*") : f],
      ["social-crud/rules.js", "social-crud/leads.js", "social-crud/shared/verify-auth.js", "social-crud/shared/email.js"],
    ))
    content {
      filename = source.value
      content  = file("${path.module}/lambda/${source.value}")
    }
  }
}

resource "aws_lambda_function" "social_agent" {
  filename         = data.archive_file.social_agent.output_path
  function_name    = "${var.project_name}-social-agent"
  role             = aws_iam_role.social_agent.arn
  handler          = "social-agent/agent.handler"
  source_code_hash = data.archive_file.social_agent.output_base64sha256
  runtime          = local.node_runtime
  publish          = true
  # An in-person event is 14 texts, each around 10 seconds, four at a time.
  timeout     = 900
  memory_size = 256

  environment {
    variables = {
      MODEL_ID                = "us.${var.social_agent_model_id}"
      SOCIAL_POSTS_TABLE_NAME = aws_dynamodb_table.social_posts.name
      MEETUPS_TABLE_NAME      = aws_dynamodb_table.meetups.name
      USERS_TABLE_NAME        = aws_dynamodb_table.users.name
      ADMIN_EMAILS            = var.admin_emails
      SES_FROM_EMAIL          = var.email_from
      APP_URL                 = var.app_url
      # verify-auth.js, which holds the organiser rule, expects these.
      COGNITO_USER_POOL_ID = aws_cognito_user_pool.user_pool.id
      COGNITO_CLIENT_ID    = aws_cognito_user_pool_client.web_client.id
    }
  }

  tags = {
    Name = "${var.project_name}-social-agent"
  }
}

resource "aws_cloudwatch_log_group" "social_agent_logs" {
  name              = "/aws/lambda/${aws_lambda_function.social_agent.function_name}"
  retention_in_days = 14
}

# Only events that have, or just lost, a social media plan reach the agent. It
# ignores changes no post mentions, such as registrations.
resource "aws_lambda_event_source_mapping" "social_agent_meetups" {
  event_source_arn       = aws_dynamodb_table.meetups.stream_arn
  function_name          = aws_lambda_alias.live["social-agent"].arn
  starting_position      = "LATEST"
  batch_size             = 1
  maximum_retry_attempts = 2

  filter_criteria {
    filter {
      pattern = jsonencode({ dynamodb = { NewImage = { socialPlan = { M = { note = { S = [{ exists = true }] } } } } } })
    }
    filter {
      pattern = jsonencode({ dynamodb = { OldImage = { socialPlan = { M = { note = { S = [{ exists = true }] } } } } } })
    }
  }

  depends_on = [aws_iam_role_policy.social_agent]
}

# ------------------------------------------
# IAM: its own role, so only the agent can call the model, and only this one.
# ------------------------------------------
resource "aws_iam_role" "social_agent" {
  name = "${var.project_name}-social-agent-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "social_agent_basic" {
  role       = aws_iam_role.social_agent.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "social_agent" {
  name = "${var.project_name}-social-agent-policy"
  role = aws_iam_role.social_agent.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = "bedrock:InvokeModel"
        # The US profile may run the model in any of its US regions.
        Resource = [
          "arn:aws:bedrock:${data.aws_region.current.name}:${data.aws_caller_identity.current.account_id}:inference-profile/us.${var.social_agent_model_id}",
          "arn:aws:bedrock:us-*::foundation-model/${var.social_agent_model_id}",
        ]
      },
      {
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem"]
        Resource = aws_dynamodb_table.social_posts.arn
      },
      {
        Effect   = "Allow"
        Action   = "dynamodb:GetItem"
        Resource = aws_dynamodb_table.meetups.arn
      },
      {
        Effect   = "Allow"
        Action   = ["dynamodb:GetRecords", "dynamodb:GetShardIterator", "dynamodb:DescribeStream", "dynamodb:ListStreams"]
        Resource = "${aws_dynamodb_table.meetups.arn}/stream/*"
      },
      {
        # Finds the main leads to email.
        Effect   = "Allow"
        Action   = "dynamodb:Scan"
        Resource = aws_dynamodb_table.users.arn
      },
      {
        Effect   = "Allow"
        Action   = "ses:SendEmail"
        Resource = "*"
        Condition = {
          StringEquals = { "ses:FromAddress" = var.email_from }
        }
      },
    ]
  })
}
