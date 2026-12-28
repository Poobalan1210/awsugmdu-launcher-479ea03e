terraform {
  required_version = ">= 1.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.0"
    }
  }

  # Remote state management with S3 + DynamoDB locking
  # Uncomment after creating the state bucket and lock table:
  #   aws s3api create-bucket --bucket awsug-terraform-state --region us-east-1
  #   aws s3api put-bucket-versioning --bucket awsug-terraform-state --versioning-configuration Status=Enabled
  #   aws dynamodb create-table --table-name awsug-terraform-lock \
  #     --attribute-definitions AttributeName=LockID,AttributeType=S \
  #     --key-schema AttributeName=LockID,KeyType=HASH \
  #     --billing-mode PAY_PER_REQUEST --region us-east-1
  #
  # backend "s3" {
  #   bucket         = "awsug-terraform-state"
  #   key            = "awsug-infrastructure/terraform.tfstate"
  #   region         = "us-east-1"
  #   dynamodb_table = "awsug-terraform-lock"
  #   encrypt        = true
  # }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project     = "AWS-UG-Madurai"
      Environment = var.environment
      ManagedBy   = "Terraform"
    }
  }
}

# Variables
variable "aws_region" {
  description = "AWS region for resources"
  type        = string
  default     = "us-east-1"
}

variable "environment" {
  description = "Environment name (dev, staging, prod)"
  type        = string
  default     = "dev"
}

variable "project_name" {
  description = "Project name prefix"
  type        = string
  default     = "awsug"
}

variable "allowed_cors_origins" {
  description = "Allowed CORS origins for API and S3"
  type        = list(string)
  default = [
    "http://localhost:5173",
    "http://localhost:8080",
    "http://localhost:3000",
    "http://localhost:5174",
    "https://awsugmdu.in",
    "https://www.awsugmdu.in",
    "https://awsugmdu-launcher-479ea03e.vercel.app",
    "https://*.vercel.app"
  ]
}

variable "admin_emails" {
  description = "Comma-separated list of admin email addresses"
  type        = string
  default     = "poobalan1210@gmail.com"
}

# Data sources
data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

# DynamoDB Table for User Profiles
resource "aws_dynamodb_table" "users" {
  name         = "${var.project_name}-users"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "userId"

  attribute {
    name = "userId"
    type = "S"
  }

  attribute {
    name = "email"
    type = "S"
  }

  global_secondary_index {
    name            = "email-index"
    hash_key        = "email"
    projection_type = "ALL"
  }

  point_in_time_recovery {
    enabled = true
  }

  deletion_protection_enabled = true

  lifecycle {
    prevent_destroy = true
  }

  tags = {
    Name = "${var.project_name}-users-table"
  }
}

# DynamoDB Table for Meetups
resource "aws_dynamodb_table" "meetups" {
  name         = "${var.project_name}-meetups"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  # Tells the social drafting agent when an event or its social media plan changes.
  stream_enabled   = true
  stream_view_type = "NEW_AND_OLD_IMAGES"

  attribute {
    name = "id"
    type = "S"
  }

  attribute {
    name = "status"
    type = "S"
  }

  attribute {
    name = "date"
    type = "S"
  }

  attribute {
    name = "sprintId"
    type = "S"
  }

  attribute {
    name = "certificationGroupId"
    type = "S"
  }

  global_secondary_index {
    name            = "status-index"
    hash_key        = "status"
    projection_type = "ALL"
  }

  global_secondary_index {
    name            = "date-index"
    hash_key        = "date"
    projection_type = "ALL"
  }

  global_secondary_index {
    name            = "sprintId-index"
    hash_key        = "sprintId"
    projection_type = "ALL"
  }

  global_secondary_index {
    name            = "certificationGroupId-index"
    hash_key        = "certificationGroupId"
    projection_type = "ALL"
  }

  point_in_time_recovery {
    enabled = true
  }

  deletion_protection_enabled = true

  lifecycle {
    prevent_destroy = true
  }

  tags = {
    Name = "${var.project_name}-meetups-table"
  }
}

# DynamoDB Table for Sprints
resource "aws_dynamodb_table" "sprints" {
  name         = "${var.project_name}-sprints"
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
    name = "startDate"
    type = "S"
  }

  global_secondary_index {
    name            = "status-index"
    hash_key        = "status"
    projection_type = "ALL"
  }

  global_secondary_index {
    name            = "startDate-index"
    hash_key        = "startDate"
    projection_type = "ALL"
  }

  point_in_time_recovery {
    enabled = true
  }

  deletion_protection_enabled = true

  lifecycle {
    prevent_destroy = true
  }

  tags = {
    Name = "${var.project_name}-sprints-table"
  }
}

# S3 Bucket for Profile Photos
resource "aws_s3_bucket" "profile_photos" {
  bucket = "${var.project_name}-profile-photos-${data.aws_caller_identity.current.account_id}"

  force_destroy = false

  lifecycle {
    prevent_destroy = true
  }

  tags = {
    Name = "${var.project_name}-profile-photos"
  }
}

# Enable versioning for profile photos to protect against accidental overwrites/deletes
resource "aws_s3_bucket_versioning" "profile_photos" {
  bucket = aws_s3_bucket.profile_photos.id
  versioning_configuration {
    status = "Enabled"
  }
}

# S3 Bucket for Meetup Posters
resource "aws_s3_bucket" "meetup_posters" {
  bucket = "${var.project_name}-meetup-posters-${data.aws_caller_identity.current.account_id}"

  force_destroy = false

  lifecycle {
    prevent_destroy = true
  }

  tags = {
    Name = "${var.project_name}-meetup-posters"
  }
}

# Enable versioning for meetup posters to protect against accidental overwrites/deletes
resource "aws_s3_bucket_versioning" "meetup_posters" {
  bucket = aws_s3_bucket.meetup_posters.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_public_access_block" "meetup_posters" {
  bucket = aws_s3_bucket.meetup_posters.id

  block_public_acls       = false
  block_public_policy     = false
  ignore_public_acls      = false
  restrict_public_buckets = false
}

resource "aws_s3_bucket_cors_configuration" "meetup_posters" {
  bucket = aws_s3_bucket.meetup_posters.id

  cors_rule {
    allowed_headers = ["*"]
    allowed_methods = ["GET", "PUT", "POST", "DELETE", "HEAD"]
    allowed_origins = var.allowed_cors_origins
    expose_headers  = ["ETag", "x-amz-server-side-encryption", "x-amz-request-id", "x-amz-id-2"]
    max_age_seconds = 3000
  }
}

resource "aws_s3_bucket_public_access_block" "profile_photos" {
  bucket = aws_s3_bucket.profile_photos.id

  block_public_acls       = false
  block_public_policy     = false
  ignore_public_acls      = false
  restrict_public_buckets = false
}

resource "aws_s3_bucket_cors_configuration" "profile_photos" {
  bucket = aws_s3_bucket.profile_photos.id

  cors_rule {
    allowed_headers = ["*"]
    allowed_methods = ["GET", "PUT", "POST", "DELETE", "HEAD"]
    allowed_origins = var.allowed_cors_origins
    expose_headers  = ["ETag", "x-amz-server-side-encryption", "x-amz-request-id", "x-amz-id-2"]
    max_age_seconds = 3000
  }
}

# IAM Role for Lambda Functions
resource "aws_iam_role" "lambda_execution" {
  name = "${var.project_name}-lambda-execution-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Action = "sts:AssumeRole"
        Effect = "Allow"
        Principal = {
          Service = "lambda.amazonaws.com"
        }
      }
    ]
  })
}

# IAM Policy for Lambda to access DynamoDB
resource "aws_iam_role_policy" "lambda_dynamodb" {
  name = "${var.project_name}-lambda-dynamodb-policy"
  role = aws_iam_role.lambda_execution.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "dynamodb:PutItem",
          "dynamodb:GetItem",
          "dynamodb:BatchGetItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Query",
          "dynamodb:Scan"
        ]
        Resource = [
          aws_dynamodb_table.users.arn,
          "${aws_dynamodb_table.users.arn}/index/*",
          aws_dynamodb_table.meetups.arn,
          "${aws_dynamodb_table.meetups.arn}/index/*",
          aws_dynamodb_table.sprints.arn,
          "${aws_dynamodb_table.sprints.arn}/index/*",
          aws_dynamodb_table.colleges.arn,
          "${aws_dynamodb_table.colleges.arn}/index/*",
          aws_dynamodb_table.cloud_clubs.arn,
          "${aws_dynamodb_table.cloud_clubs.arn}/index/*",
          aws_dynamodb_table.discussions.arn,
          "${aws_dynamodb_table.discussions.arn}/index/*",
          aws_dynamodb_table.orders.arn,
          "${aws_dynamodb_table.orders.arn}/index/*",
          aws_dynamodb_table.spotlight.arn,
          "${aws_dynamodb_table.spotlight.arn}/index/*"
        ]
      }
    ]
  })
}

# IAM Policy for Lambda to access S3
resource "aws_iam_role_policy" "lambda_s3" {
  name = "${var.project_name}-lambda-s3-policy"
  role = aws_iam_role.lambda_execution.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "s3:PutObject",
          "s3:GetObject",
          "s3:DeleteObject"
        ]
        Resource = [
          "${aws_s3_bucket.profile_photos.arn}/*",
          "${aws_s3_bucket.meetup_posters.arn}/*"
        ]
      },
      {
        Effect = "Allow"
        Action = [
          "s3:ListBucket"
        ]
        Resource = [
          aws_s3_bucket.profile_photos.arn,
          aws_s3_bucket.meetup_posters.arn
        ]
      }
    ]
  })
}

# IAM Policy for Lambda to delete Cognito user
resource "aws_iam_role_policy" "lambda_cognito" {
  name = "${var.project_name}-lambda-cognito-policy"
  role = aws_iam_role.lambda_execution.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "cognito-idp:AdminDeleteUser"
        ]
        Resource = [
          aws_cognito_user_pool.user_pool.arn
        ]
      }
    ]
  })
}

# IAM Policy for Lambda basic execution
resource "aws_iam_role_policy_attachment" "lambda_basic" {
  role       = aws_iam_role.lambda_execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# Archive Lambda functions
data "archive_file" "user_profile_creation" {
  type        = "zip"
  source_dir  = "${path.module}/lambda/user-profile-creation"
  output_path = "${path.module}/lambda/user-profile-creation.zip"
  excludes    = ["node_modules", "*.zip"]
}

data "archive_file" "meetup_verification" {
  type        = "zip"
  source_dir  = "${path.module}/lambda/meetup-verification"
  output_path = "${path.module}/lambda/meetup-verification.zip"
  excludes    = ["node_modules", "*.zip"]
}

data "archive_file" "meetups_crud" {
  type        = "zip"
  source_dir  = "${path.module}/lambda/meetups-crud"
  output_path = "${path.module}/lambda/meetups-crud.zip"
  excludes    = ["node_modules", "*.zip"]
}

data "archive_file" "s3_upload" {
  type        = "zip"
  source_dir  = "${path.module}/lambda/s3-upload"
  output_path = "${path.module}/lambda/s3-upload.zip"
  excludes    = ["node_modules", "*.zip"]
}

data "archive_file" "sprints_crud" {
  type        = "zip"
  source_dir  = "${path.module}/lambda/sprints-crud"
  output_path = "${path.module}/lambda/sprints-crud.zip"
  excludes    = ["node_modules", "*.zip"]
}

data "archive_file" "users_crud" {
  type        = "zip"
  source_dir  = "${path.module}/lambda/users-crud"
  output_path = "${path.module}/lambda/users-crud.zip"
  excludes    = ["node_modules", "*.zip"]
}

# Lambda: User Profile Creation
resource "aws_lambda_function" "user_profile_creation" {
  filename         = data.archive_file.user_profile_creation.output_path
  function_name    = "${var.project_name}-user-profile-creation"
  role             = aws_iam_role.lambda_execution.arn
  handler          = "index.handler"
  source_code_hash = data.archive_file.user_profile_creation.output_base64sha256
  runtime          = "nodejs20.x"
  timeout          = 30

  environment {
    variables = {
      USERS_TABLE_NAME = aws_dynamodb_table.users.name
      # AWS_REGION is automatically provided by Lambda runtime
    }
  }

  tags = {
    Name = "${var.project_name}-user-profile-creation"
  }
}

# Lambda: Meetup Verification
resource "aws_lambda_function" "meetup_verification" {
  filename         = data.archive_file.meetup_verification.output_path
  function_name    = "${var.project_name}-meetup-verification"
  role             = aws_iam_role.lambda_execution.arn
  handler          = "index.handler"
  source_code_hash = data.archive_file.meetup_verification.output_base64sha256
  runtime          = "nodejs20.x"
  timeout          = 30

  tags = {
    Name = "${var.project_name}-meetup-verification"
  }
}

# Lambda: Meetups CRUD
resource "aws_lambda_function" "meetups_crud" {
  filename         = data.archive_file.meetups_crud.output_path
  function_name    = "${var.project_name}-meetups-crud"
  role             = aws_iam_role.lambda_execution.arn
  handler          = "index.handler"
  source_code_hash = data.archive_file.meetups_crud.output_base64sha256
  runtime          = "nodejs20.x"
  timeout          = 30

  environment {
    variables = {
      # Read by verify-auth.js to check sign-in tokens and organiser access.
      COGNITO_USER_POOL_ID       = aws_cognito_user_pool.user_pool.id
      COGNITO_CLIENT_ID          = aws_cognito_user_pool_client.web_client.id
      ADMIN_EMAILS               = var.admin_emails
      MEETUPS_TABLE_NAME         = aws_dynamodb_table.meetups.name
      USERS_TABLE_NAME           = aws_dynamodb_table.users.name
      COLLEGES_TABLE_NAME        = aws_dynamodb_table.colleges.name
      MEETUP_FEEDBACK_TABLE_NAME = aws_dynamodb_table.meetup_feedback.name
      # Posters copied from Meetup by "Sync from Meetup" (meetup-sync.js)
      MEETUP_POSTERS_BUCKET            = aws_s3_bucket.meetup_posters.id
      CLOUDFRONT_MEETUP_POSTERS_DOMAIN = aws_cloudfront_distribution.meetup_posters.domain_name
      SES_FROM_EMAIL                   = "info@awsugmdu.in"
      APP_URL                          = "https://www.awsugmdu.in"
    }
  }

  tags = {
    Name = "${var.project_name}-meetups-crud"
  }
}

# Lambda: S3 Upload (Presigned URL Generator)
resource "aws_lambda_function" "s3_upload" {
  filename         = data.archive_file.s3_upload.output_path
  function_name    = "${var.project_name}-s3-upload"
  role             = aws_iam_role.lambda_execution.arn
  handler          = "index.handler"
  source_code_hash = data.archive_file.s3_upload.output_base64sha256
  runtime          = "nodejs20.x"
  timeout          = 30

  environment {
    variables = {
      # Read by verify-auth.js to check sign-in tokens and organiser access.
      COGNITO_USER_POOL_ID             = aws_cognito_user_pool.user_pool.id
      COGNITO_CLIENT_ID                = aws_cognito_user_pool_client.web_client.id
      USERS_TABLE_NAME                 = aws_dynamodb_table.users.name
      ADMIN_EMAILS                     = var.admin_emails
      MEETUP_POSTERS_BUCKET            = aws_s3_bucket.meetup_posters.id
      PROFILE_PHOTOS_BUCKET            = aws_s3_bucket.profile_photos.id
      CLOUDFRONT_PROFILE_PHOTOS_DOMAIN = aws_cloudfront_distribution.profile_photos.domain_name
      CLOUDFRONT_MEETUP_POSTERS_DOMAIN = aws_cloudfront_distribution.meetup_posters.domain_name
      BADGE_IMAGES_BUCKET              = aws_s3_bucket.badge_images.id
    }
  }

  tags = {
    Name = "${var.project_name}-s3-upload"
  }
}

# Lambda: Sprints CRUD
resource "aws_lambda_function" "sprints_crud" {
  filename         = data.archive_file.sprints_crud.output_path
  function_name    = "${var.project_name}-sprints-crud"
  role             = aws_iam_role.lambda_execution.arn
  handler          = "index.handler"
  source_code_hash = data.archive_file.sprints_crud.output_base64sha256
  runtime          = "nodejs20.x"
  timeout          = 30

  environment {
    variables = {
      # Read by verify-auth.js to check sign-in tokens and organiser access.
      COGNITO_USER_POOL_ID = aws_cognito_user_pool.user_pool.id
      COGNITO_CLIENT_ID    = aws_cognito_user_pool_client.web_client.id
      ADMIN_EMAILS         = var.admin_emails
      SPRINTS_TABLE_NAME   = aws_dynamodb_table.sprints.name
      USERS_TABLE_NAME     = aws_dynamodb_table.users.name
    }
  }

  tags = {
    Name = "${var.project_name}-sprints-crud"
  }
}

# Lambda: Users CRUD
resource "aws_lambda_function" "users_crud" {
  filename         = data.archive_file.users_crud.output_path
  function_name    = "${var.project_name}-users-crud"
  role             = aws_iam_role.lambda_execution.arn
  handler          = "index.handler"
  source_code_hash = data.archive_file.users_crud.output_base64sha256
  runtime          = "nodejs20.x"
  timeout          = 30
  # GET /users reads and serialises the whole users table. At the default
  # 128 MB it already peaked at 116 MB while reading only the first 1 MB page.
  # Lambda's CPU share grows with memory, and unpacking the table needs it.
  memory_size = 512

  environment {
    variables = {
      # Read by verify-auth.js to check sign-in tokens and organiser access.
      COGNITO_CLIENT_ID      = aws_cognito_user_pool_client.web_client.id
      USERS_TABLE_NAME       = aws_dynamodb_table.users.name
      COLLEGES_TABLE_NAME    = aws_dynamodb_table.colleges.name
      CLOUD_CLUBS_TABLE_NAME = aws_dynamodb_table.cloud_clubs.name
      MEETUPS_TABLE_NAME     = aws_dynamodb_table.meetups.name
      SPRINTS_TABLE_NAME     = aws_dynamodb_table.sprints.name
      DISCUSSIONS_TABLE_NAME = aws_dynamodb_table.discussions.name
      ORDERS_TABLE_NAME      = aws_dynamodb_table.orders.name
      # Account deletion removes the member's Builder Center items and claim locks.
      BUILDER_CONTENT_TABLE_NAME = aws_dynamodb_table.builder_content.name
      COGNITO_USER_POOL_ID       = aws_cognito_user_pool.user_pool.id
      PROFILE_PHOTOS_BUCKET      = aws_s3_bucket.profile_photos.id
      MEETUP_POSTERS_BUCKET      = aws_s3_bucket.meetup_posters.id
      ADMIN_EMAILS               = var.admin_emails
    }
  }

  tags = {
    Name = "${var.project_name}-users-crud"
  }
}


# API Gateway
resource "aws_api_gateway_rest_api" "api" {
  name        = "${var.project_name}-api"
  description = "API for AWS User Group Madurai"

  # Compress responses over 1 KB for clients that accept it (every browser
  # does). The JSON lists shrink to a fraction of their size.
  minimum_compression_size = 1024

  endpoint_configuration {
    types = ["REGIONAL"]
  }
}

resource "aws_api_gateway_resource" "users" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_rest_api.api.root_resource_id
  path_part   = "users"
}

resource "aws_api_gateway_resource" "users_id" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.users.id
  path_part   = "{userId}"
}

resource "aws_api_gateway_resource" "meetup" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_rest_api.api.root_resource_id
  path_part   = "meetup"
}

resource "aws_api_gateway_resource" "meetup_verify" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.meetup.id
  path_part   = "verify"
}

resource "aws_api_gateway_resource" "meetups" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_rest_api.api.root_resource_id
  path_part   = "meetups"
}

resource "aws_api_gateway_resource" "meetups_id" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.meetups.id
  path_part   = "{id}"
}

resource "aws_api_gateway_resource" "meetups_id_publish" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.meetups_id.id
  path_part   = "publish"
}

resource "aws_api_gateway_resource" "meetups_id_register" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.meetups_id.id
  path_part   = "register"
}

resource "aws_api_gateway_resource" "meetups_id_participants" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.meetups_id.id
  path_part   = "participants"
}

resource "aws_api_gateway_resource" "meetups_id_mark_attendance" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.meetups_id.id
  path_part   = "mark-attendance"
}

resource "aws_api_gateway_resource" "meetups_id_end" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.meetups_id.id
  path_part   = "end"
}

resource "aws_api_gateway_resource" "meetups_id_photos" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.meetups_id.id
  path_part   = "photos"
}

resource "aws_api_gateway_resource" "meetups_id_report" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.meetups_id.id
  path_part   = "report"
}

resource "aws_api_gateway_resource" "upload" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_rest_api.api.root_resource_id
  path_part   = "upload"
}

resource "aws_api_gateway_resource" "sprints" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_rest_api.api.root_resource_id
  path_part   = "sprints"
}

resource "aws_api_gateway_resource" "sprints_id" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.sprints.id
  path_part   = "{id}"
}

resource "aws_api_gateway_resource" "sprints_id_sessions" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.sprints_id.id
  path_part   = "sessions"
}

resource "aws_api_gateway_resource" "sprints_id_sessions_sessionid" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.sprints_id_sessions.id
  path_part   = "{sessionId}"
}

resource "aws_api_gateway_resource" "sprints_id_sessions_sessionid_register" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.sprints_id_sessions_sessionid.id
  path_part   = "register"
}

resource "aws_api_gateway_resource" "sprints_id_register" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.sprints_id.id
  path_part   = "register"
}

resource "aws_api_gateway_resource" "sprints_id_submit" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.sprints_id.id
  path_part   = "submit"
}

resource "aws_api_gateway_resource" "sprints_id_submissions" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.sprints_id.id
  path_part   = "submissions"
}

resource "aws_api_gateway_resource" "sprints_id_submissions_submissionid" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.sprints_id_submissions.id
  path_part   = "{submissionId}"
}

resource "aws_api_gateway_resource" "sprints_id_submissions_submissionid_review" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.sprints_id_submissions_submissionid.id
  path_part   = "review"
}

resource "aws_api_gateway_resource" "sprints_id_forum" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.sprints_id.id
  path_part   = "forum"
}

resource "aws_api_gateway_resource" "sprints_id_forum_postid" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.sprints_id_forum.id
  path_part   = "{postId}"
}

resource "aws_api_gateway_resource" "sprints_id_forum_postid_reply" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.sprints_id_forum_postid.id
  path_part   = "reply"
}

# API Gateway Methods
resource "aws_api_gateway_method" "users_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.users.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "users_get" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.users.id
  http_method   = "GET"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "users_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.users.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "users_id_get" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.users_id.id
  http_method   = "GET"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "users_id_put" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.users_id.id
  http_method   = "PUT"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "users_id_delete" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.users_id.id
  http_method   = "DELETE"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "users_id_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.users_id.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "meetup_verify_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetup_verify.id
  http_method   = "POST"
  authorization = "NONE"
}

# Meetups CRUD Methods
resource "aws_api_gateway_method" "meetups_get" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups.id
  http_method   = "GET"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "meetups_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "meetups_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "meetups_id_get" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups_id.id
  http_method   = "GET"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "meetups_id_put" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups_id.id
  http_method   = "PUT"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "meetups_id_delete" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups_id.id
  http_method   = "DELETE"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "meetups_id_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups_id.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "meetups_id_publish_patch" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups_id_publish.id
  http_method   = "PATCH"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "meetups_id_publish_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups_id_publish.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "meetups_id_register_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups_id_register.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "meetups_id_register_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups_id_register.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "meetups_id_participants_get" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups_id_participants.id
  http_method   = "GET"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "meetups_id_participants_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups_id_participants.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "meetups_id_mark_attendance_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups_id_mark_attendance.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "meetups_id_mark_attendance_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups_id_mark_attendance.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "meetups_id_end_patch" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups_id_end.id
  http_method   = "PATCH"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "meetups_id_end_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups_id_end.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

# Photos methods
resource "aws_api_gateway_method" "meetups_id_photos_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups_id_photos.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "meetups_id_photos_delete" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups_id_photos.id
  http_method   = "DELETE"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "meetups_id_photos_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups_id_photos.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

# Report methods
resource "aws_api_gateway_method" "meetups_id_report_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups_id_report.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "meetups_id_report_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups_id_report.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "upload_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.upload.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "upload_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.upload.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

# Sprints CRUD Methods
resource "aws_api_gateway_method" "sprints_get" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints.id
  http_method   = "GET"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_id_get" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints_id.id
  http_method   = "GET"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_id_put" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints_id.id
  http_method   = "PUT"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_id_delete" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints_id.id
  http_method   = "DELETE"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_id_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints_id.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_id_sessions_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints_id_sessions.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_id_sessions_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints_id_sessions.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_id_sessions_sessionid_put" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints_id_sessions_sessionid.id
  http_method   = "PUT"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_id_sessions_sessionid_delete" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints_id_sessions_sessionid.id
  http_method   = "DELETE"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_id_sessions_sessionid_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints_id_sessions_sessionid.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_id_sessions_sessionid_register_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints_id_sessions_sessionid_register.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_id_sessions_sessionid_register_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints_id_sessions_sessionid_register.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_id_register_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints_id_register.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_id_register_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints_id_register.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_id_submit_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints_id_submit.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_id_submit_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints_id_submit.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_id_submissions_submissionid_review_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints_id_submissions_submissionid_review.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_id_submissions_submissionid_review_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints_id_submissions_submissionid_review.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_id_forum_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints_id_forum.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_id_forum_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints_id_forum.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_id_forum_postid_reply_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints_id_forum_postid_reply.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "sprints_id_forum_postid_reply_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.sprints_id_forum_postid_reply.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

# API Gateway Integration
resource "aws_api_gateway_integration" "users_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.users.id
  http_method = aws_api_gateway_method.users_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.users_crud.invoke_arn
}

resource "aws_api_gateway_integration" "users_get_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.users.id
  http_method = aws_api_gateway_method.users_get.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.users_crud.invoke_arn
}

resource "aws_api_gateway_integration" "users_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.users.id
  http_method = aws_api_gateway_method.users_options.http_method

  type = "MOCK"

  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_method_response" "users_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.users.id
  http_method = aws_api_gateway_method.users_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
  }
}

resource "aws_api_gateway_integration_response" "users_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.users.id
  http_method = aws_api_gateway_method.users_options.http_method
  status_code = aws_api_gateway_method_response.users_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token'"
    "method.response.header.Access-Control-Allow-Methods" = "'GET,POST,PUT,DELETE,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
  }
}

resource "aws_api_gateway_integration" "users_id_get_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.users_id.id
  http_method = aws_api_gateway_method.users_id_get.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.users_crud.invoke_arn
}

resource "aws_api_gateway_integration" "users_id_put_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.users_id.id
  http_method = aws_api_gateway_method.users_id_put.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.users_crud.invoke_arn
}

resource "aws_api_gateway_integration" "users_id_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.users_id.id
  http_method = aws_api_gateway_method.users_id_options.http_method

  type = "MOCK"

  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_method_response" "users_id_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.users_id.id
  http_method = aws_api_gateway_method.users_id_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
  }
}

resource "aws_api_gateway_integration_response" "users_id_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.users_id.id
  http_method = aws_api_gateway_method.users_id_options.http_method
  status_code = aws_api_gateway_method_response.users_id_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token'"
    "method.response.header.Access-Control-Allow-Methods" = "'GET,POST,PUT,DELETE,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
  }
}

resource "aws_api_gateway_integration" "users_id_delete_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.users_id.id
  http_method = aws_api_gateway_method.users_id_delete.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.users_crud.invoke_arn
}

resource "aws_api_gateway_integration" "meetup_verify_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetup_verify.id
  http_method = aws_api_gateway_method.meetup_verify_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.meetup_verification.invoke_arn
}

# Meetups CRUD Integrations
resource "aws_api_gateway_integration" "meetups_get_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups.id
  http_method = aws_api_gateway_method.meetups_get.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.meetups_crud.invoke_arn
}

resource "aws_api_gateway_integration" "meetups_post_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups.id
  http_method = aws_api_gateway_method.meetups_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.meetups_crud.invoke_arn
}

resource "aws_api_gateway_integration" "meetups_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups.id
  http_method = aws_api_gateway_method.meetups_options.http_method

  type = "MOCK"

  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_method_response" "meetups_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups.id
  http_method = aws_api_gateway_method.meetups_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
  }
}

resource "aws_api_gateway_integration_response" "meetups_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups.id
  http_method = aws_api_gateway_method.meetups_options.http_method
  status_code = aws_api_gateway_method_response.meetups_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token'"
    "method.response.header.Access-Control-Allow-Methods" = "'GET,POST,PUT,PATCH,DELETE,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
  }
}

resource "aws_api_gateway_integration" "meetups_id_get_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id.id
  http_method = aws_api_gateway_method.meetups_id_get.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.meetups_crud.invoke_arn
}

resource "aws_api_gateway_integration" "meetups_id_put_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id.id
  http_method = aws_api_gateway_method.meetups_id_put.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.meetups_crud.invoke_arn
}

resource "aws_api_gateway_integration" "meetups_id_delete_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id.id
  http_method = aws_api_gateway_method.meetups_id_delete.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.meetups_crud.invoke_arn
}

resource "aws_api_gateway_integration" "meetups_id_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id.id
  http_method = aws_api_gateway_method.meetups_id_options.http_method

  type = "MOCK"

  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_method_response" "meetups_id_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id.id
  http_method = aws_api_gateway_method.meetups_id_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
  }
}

resource "aws_api_gateway_integration_response" "meetups_id_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id.id
  http_method = aws_api_gateway_method.meetups_id_options.http_method
  status_code = aws_api_gateway_method_response.meetups_id_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token'"
    "method.response.header.Access-Control-Allow-Methods" = "'GET,POST,PUT,PATCH,DELETE,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
  }
}

resource "aws_api_gateway_integration" "meetups_id_publish_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_publish.id
  http_method = aws_api_gateway_method.meetups_id_publish_patch.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.meetups_crud.invoke_arn
}

resource "aws_api_gateway_integration" "meetups_id_publish_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_publish.id
  http_method = aws_api_gateway_method.meetups_id_publish_options.http_method

  type = "MOCK"

  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_method_response" "meetups_id_publish_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_publish.id
  http_method = aws_api_gateway_method.meetups_id_publish_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
  }
}

resource "aws_api_gateway_integration_response" "meetups_id_publish_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_publish.id
  http_method = aws_api_gateway_method.meetups_id_publish_options.http_method
  status_code = aws_api_gateway_method_response.meetups_id_publish_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token'"
    "method.response.header.Access-Control-Allow-Methods" = "'GET,POST,PUT,PATCH,DELETE,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
  }
}

resource "aws_api_gateway_integration" "meetups_id_end_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_end.id
  http_method = aws_api_gateway_method.meetups_id_end_patch.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.meetups_crud.invoke_arn
}

resource "aws_api_gateway_integration" "meetups_id_end_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_end.id
  http_method = aws_api_gateway_method.meetups_id_end_options.http_method

  type = "MOCK"

  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_method_response" "meetups_id_end_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_end.id
  http_method = aws_api_gateway_method.meetups_id_end_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
  }
}

resource "aws_api_gateway_integration_response" "meetups_id_end_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_end.id
  http_method = aws_api_gateway_method.meetups_id_end_options.http_method
  status_code = aws_api_gateway_method_response.meetups_id_end_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token'"
    "method.response.header.Access-Control-Allow-Methods" = "'GET,POST,PUT,PATCH,DELETE,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
  }
}

# Photos integrations
resource "aws_api_gateway_integration" "meetups_id_photos_post_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_photos.id
  http_method = aws_api_gateway_method.meetups_id_photos_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.meetups_crud.invoke_arn
}

resource "aws_api_gateway_integration" "meetups_id_photos_delete_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_photos.id
  http_method = aws_api_gateway_method.meetups_id_photos_delete.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.meetups_crud.invoke_arn
}

resource "aws_api_gateway_integration" "meetups_id_photos_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_photos.id
  http_method = aws_api_gateway_method.meetups_id_photos_options.http_method

  type = "MOCK"

  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_method_response" "meetups_id_photos_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_photos.id
  http_method = aws_api_gateway_method.meetups_id_photos_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
  }
}

resource "aws_api_gateway_integration_response" "meetups_id_photos_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_photos.id
  http_method = aws_api_gateway_method.meetups_id_photos_options.http_method
  status_code = aws_api_gateway_method_response.meetups_id_photos_options_200.status_code

  depends_on = [aws_api_gateway_integration.meetups_id_photos_options_lambda]

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token'"
    "method.response.header.Access-Control-Allow-Methods" = "'GET,POST,PUT,PATCH,DELETE,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
  }
}

# Report integrations
resource "aws_api_gateway_integration" "meetups_id_report_post_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_report.id
  http_method = aws_api_gateway_method.meetups_id_report_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.meetups_crud.invoke_arn
}

resource "aws_api_gateway_integration" "meetups_id_report_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_report.id
  http_method = aws_api_gateway_method.meetups_id_report_options.http_method

  type = "MOCK"

  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_method_response" "meetups_id_report_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_report.id
  http_method = aws_api_gateway_method.meetups_id_report_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
  }
}

resource "aws_api_gateway_method_response" "meetups_id_report_post_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_report.id
  http_method = aws_api_gateway_method.meetups_id_report_post.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Origin"  = true
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
  }
}

resource "aws_api_gateway_integration_response" "meetups_id_report_post" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_report.id
  http_method = aws_api_gateway_method.meetups_id_report_post.http_method
  status_code = aws_api_gateway_method_response.meetups_id_report_post_200.status_code

  depends_on = [aws_api_gateway_integration.meetups_id_report_post_lambda]

  response_parameters = {
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token'"
    "method.response.header.Access-Control-Allow-Methods" = "'GET,POST,PUT,PATCH,DELETE,OPTIONS'"
  }
}

resource "aws_api_gateway_integration_response" "meetups_id_report_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_report.id
  http_method = aws_api_gateway_method.meetups_id_report_options.http_method
  status_code = aws_api_gateway_method_response.meetups_id_report_options_200.status_code

  depends_on = [aws_api_gateway_integration.meetups_id_report_options_lambda]

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token'"
    "method.response.header.Access-Control-Allow-Methods" = "'GET,POST,PUT,PATCH,DELETE,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
  }
}

resource "aws_api_gateway_integration" "meetups_id_register_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_register.id
  http_method = aws_api_gateway_method.meetups_id_register_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.meetups_crud.invoke_arn
}

resource "aws_api_gateway_integration" "meetups_id_register_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_register.id
  http_method = aws_api_gateway_method.meetups_id_register_options.http_method

  type = "MOCK"

  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_method_response" "meetups_id_register_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_register.id
  http_method = aws_api_gateway_method.meetups_id_register_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
  }
}

resource "aws_api_gateway_integration_response" "meetups_id_register_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_register.id
  http_method = aws_api_gateway_method.meetups_id_register_options.http_method
  status_code = aws_api_gateway_method_response.meetups_id_register_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token'"
    "method.response.header.Access-Control-Allow-Methods" = "'GET,POST,PUT,PATCH,DELETE,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
  }
}

# Participants endpoint integrations
resource "aws_api_gateway_integration" "meetups_id_participants_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_participants.id
  http_method = aws_api_gateway_method.meetups_id_participants_get.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.meetups_crud.invoke_arn
}

resource "aws_api_gateway_integration" "meetups_id_participants_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_participants.id
  http_method = aws_api_gateway_method.meetups_id_participants_options.http_method

  type = "MOCK"

  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_method_response" "meetups_id_participants_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_participants.id
  http_method = aws_api_gateway_method.meetups_id_participants_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
  }
}

resource "aws_api_gateway_integration_response" "meetups_id_participants_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_participants.id
  http_method = aws_api_gateway_method.meetups_id_participants_options.http_method
  status_code = aws_api_gateway_method_response.meetups_id_participants_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token'"
    "method.response.header.Access-Control-Allow-Methods" = "'GET,POST,PUT,PATCH,DELETE,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
  }
}

# Mark Attendance endpoint integrations
resource "aws_api_gateway_integration" "meetups_id_mark_attendance_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_mark_attendance.id
  http_method = aws_api_gateway_method.meetups_id_mark_attendance_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.meetups_crud.invoke_arn
}

resource "aws_api_gateway_integration" "meetups_id_mark_attendance_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_mark_attendance.id
  http_method = aws_api_gateway_method.meetups_id_mark_attendance_options.http_method

  type = "MOCK"

  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_method_response" "meetups_id_mark_attendance_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_mark_attendance.id
  http_method = aws_api_gateway_method.meetups_id_mark_attendance_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
  }
}

resource "aws_api_gateway_integration_response" "meetups_id_mark_attendance_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_mark_attendance.id
  http_method = aws_api_gateway_method.meetups_id_mark_attendance_options.http_method
  status_code = aws_api_gateway_method_response.meetups_id_mark_attendance_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token'"
    "method.response.header.Access-Control-Allow-Methods" = "'GET,POST,PUT,PATCH,DELETE,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
  }
}

resource "aws_api_gateway_integration" "upload_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.upload.id
  http_method = aws_api_gateway_method.upload_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.s3_upload.invoke_arn
}

resource "aws_api_gateway_integration" "upload_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.upload.id
  http_method = aws_api_gateway_method.upload_options.http_method

  type = "MOCK"

  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_method_response" "upload_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.upload.id
  http_method = aws_api_gateway_method.upload_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
  }
}

resource "aws_api_gateway_integration_response" "upload_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.upload.id
  http_method = aws_api_gateway_method.upload_options.http_method
  status_code = aws_api_gateway_method_response.upload_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token'"
    "method.response.header.Access-Control-Allow-Methods" = "'GET,POST,PUT,PATCH,DELETE,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
  }
}

# Sprints CRUD Integrations
resource "aws_api_gateway_integration" "sprints_get_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints.id
  http_method = aws_api_gateway_method.sprints_get.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

resource "aws_api_gateway_integration" "sprints_post_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints.id
  http_method = aws_api_gateway_method.sprints_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

resource "aws_api_gateway_integration" "sprints_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints.id
  http_method = aws_api_gateway_method.sprints_options.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_get_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id.id
  http_method = aws_api_gateway_method.sprints_id_get.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_put_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id.id
  http_method = aws_api_gateway_method.sprints_id_put.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_delete_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id.id
  http_method = aws_api_gateway_method.sprints_id_delete.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id.id
  http_method = aws_api_gateway_method.sprints_id_options.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_sessions_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_sessions.id
  http_method = aws_api_gateway_method.sprints_id_sessions_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_sessions_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_sessions.id
  http_method = aws_api_gateway_method.sprints_id_sessions_options.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_sessions_sessionid_put_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_sessions_sessionid.id
  http_method = aws_api_gateway_method.sprints_id_sessions_sessionid_put.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_sessions_sessionid_delete_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_sessions_sessionid.id
  http_method = aws_api_gateway_method.sprints_id_sessions_sessionid_delete.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_sessions_sessionid_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_sessions_sessionid.id
  http_method = aws_api_gateway_method.sprints_id_sessions_sessionid_options.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_sessions_sessionid_register_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_sessions_sessionid_register.id
  http_method = aws_api_gateway_method.sprints_id_sessions_sessionid_register_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_sessions_sessionid_register_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_sessions_sessionid_register.id
  http_method = aws_api_gateway_method.sprints_id_sessions_sessionid_register_options.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_register_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_register.id
  http_method = aws_api_gateway_method.sprints_id_register_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_register_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_register.id
  http_method = aws_api_gateway_method.sprints_id_register_options.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_submit_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_submit.id
  http_method = aws_api_gateway_method.sprints_id_submit_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_submit_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_submit.id
  http_method = aws_api_gateway_method.sprints_id_submit_options.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_submissions_submissionid_review_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_submissions_submissionid_review.id
  http_method = aws_api_gateway_method.sprints_id_submissions_submissionid_review_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_submissions_submissionid_review_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_submissions_submissionid_review.id
  http_method = aws_api_gateway_method.sprints_id_submissions_submissionid_review_options.http_method

  type = "MOCK"

  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_method_response" "sprints_id_submissions_submissionid_review_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_submissions_submissionid_review.id
  http_method = aws_api_gateway_method.sprints_id_submissions_submissionid_review_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
  }

  depends_on = [aws_api_gateway_method.sprints_id_submissions_submissionid_review_options]
}

resource "aws_api_gateway_integration_response" "sprints_id_submissions_submissionid_review_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_submissions_submissionid_review.id
  http_method = aws_api_gateway_method.sprints_id_submissions_submissionid_review_options.http_method
  status_code = aws_api_gateway_method_response.sprints_id_submissions_submissionid_review_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token'"
    "method.response.header.Access-Control-Allow-Methods" = "'POST,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
  }

  depends_on = [aws_api_gateway_integration.sprints_id_submissions_submissionid_review_options_lambda]
}

resource "aws_api_gateway_integration" "sprints_id_forum_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_forum.id
  http_method = aws_api_gateway_method.sprints_id_forum_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_forum_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_forum.id
  http_method = aws_api_gateway_method.sprints_id_forum_options.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_forum_postid_reply_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_forum_postid_reply.id
  http_method = aws_api_gateway_method.sprints_id_forum_postid_reply_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_forum_postid_reply_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_forum_postid_reply.id
  http_method = aws_api_gateway_method.sprints_id_forum_postid_reply_options.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_function.sprints_crud.invoke_arn
}

# Lambda Permissions for API Gateway
resource "aws_lambda_permission" "api_users" {
  statement_id  = "AllowExecutionFromAPIGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.users_crud.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_api_gateway_rest_api.api.execution_arn}/*/*"
}

resource "aws_lambda_permission" "api_user_profile_creation" {
  statement_id  = "AllowExecutionFromAPIGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.user_profile_creation.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_api_gateway_rest_api.api.execution_arn}/*/*"
}

resource "aws_lambda_permission" "api_meetup" {
  statement_id  = "AllowExecutionFromAPIGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.meetup_verification.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_api_gateway_rest_api.api.execution_arn}/*/*"
}

resource "aws_lambda_permission" "api_meetups_crud" {
  statement_id  = "AllowExecutionFromAPIGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.meetups_crud.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_api_gateway_rest_api.api.execution_arn}/*/*"
}

resource "aws_lambda_permission" "api_s3_upload" {
  statement_id  = "AllowExecutionFromAPIGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.s3_upload.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_api_gateway_rest_api.api.execution_arn}/*/*"
}

resource "aws_lambda_permission" "api_sprints_crud" {
  statement_id  = "AllowExecutionFromAPIGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.sprints_crud.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_api_gateway_rest_api.api.execution_arn}/*/*"
}

# API Gateway Deployment
resource "aws_api_gateway_deployment" "api" {
  # Force new deployment when Lambda code changes
  triggers = {
    redeployment = sha1(jsonencode([
      aws_api_gateway_rest_api.api.minimum_compression_size,
      aws_api_gateway_integration.users_id_delete_lambda.id,
      aws_lambda_function.users_crud.source_code_hash,
      aws_api_gateway_integration.meetups_id_delete_lambda.id,
      aws_api_gateway_integration.meetups_id_end_lambda.id,
      aws_api_gateway_integration.meetups_id_end_options_lambda.id,
      aws_api_gateway_integration.meetups_sync_meetup_lambda.id,
      aws_api_gateway_integration.meetups_sync_meetup_options_lambda.id,
      aws_api_gateway_integration.meetups_id_photos_post_lambda.id,
      aws_api_gateway_integration.meetups_id_photos_delete_lambda.id,
      aws_api_gateway_integration.meetups_id_photos_options_lambda.id,
      aws_api_gateway_integration.meetups_id_report_post_lambda.id,
      aws_api_gateway_integration.meetups_id_report_options_lambda.id,
      aws_api_gateway_integration.meetups_id_mark_attendance_lambda.id,
      aws_api_gateway_integration.meetups_id_mark_attendance_options_lambda.id,
      # Speaker invitations + code of conduct
      aws_api_gateway_integration.meetups_id_invite_speaker_post_lambda.id,
      aws_api_gateway_integration.meetups_id_invite_speaker_options_lambda.id,
      aws_api_gateway_integration.meetups_id_speaker_invite_token_get_lambda.id,
      aws_api_gateway_integration.meetups_id_speaker_invite_token_post_lambda.id,
      aws_api_gateway_integration.meetups_id_speaker_invite_token_options_lambda.id,
      # Meetup feedback (post-event self-service attendance)
      aws_api_gateway_integration.meetups_id_feedback_post_lambda.id,
      aws_api_gateway_integration.meetups_id_feedback_get_lambda.id,
      aws_api_gateway_integration.meetups_id_feedback_options_mock.id,
      aws_api_gateway_integration.meetups_id_feedback_me_get_lambda.id,
      aws_api_gateway_integration.meetups_id_feedback_me_options_mock.id,
      aws_api_gateway_integration.meetups_id_feedback_settings_patch_lambda.id,
      aws_api_gateway_integration.meetups_id_feedback_settings_options_mock.id,
      aws_api_gateway_integration.sprints_id_sessions_sessionid_register_lambda.id,
      aws_api_gateway_integration.sprints_id_sessions_sessionid_register_options_lambda.id,
      aws_api_gateway_integration.upload_lambda.id,
      aws_api_gateway_integration.upload_options_lambda.id,
      aws_lambda_function.sprints_crud.source_code_hash,
      aws_lambda_function.meetups_crud.source_code_hash,
      aws_api_gateway_integration.discussions_get_lambda.id,
      aws_api_gateway_integration.discussions_post_lambda.id,
      aws_api_gateway_integration.discussions_options_lambda.id,
      aws_lambda_function.discussions_crud.source_code_hash,
      aws_api_gateway_integration.store_items_get_lambda.id,
      aws_api_gateway_integration.store_items_post_lambda.id,
      aws_api_gateway_integration.store_orders_get_lambda.id,
      aws_lambda_function.store_crud.source_code_hash,
      aws_lambda_function.user_roles_crud.source_code_hash,
      aws_lambda_function.points_crud.source_code_hash,
      aws_api_gateway_integration.users_roles_get_lambda.id,
      aws_api_gateway_integration.users_id_roles_get_lambda.id,
      aws_api_gateway_integration.users_points_activities_get_lambda.id,
      aws_api_gateway_integration.users_id_points_activities_get_lambda.id,
      aws_lambda_function.cloud_clubs_crud.source_code_hash,
      aws_lambda_function.spotlight_crud.source_code_hash,
      aws_api_gateway_integration.spotlight_id_put_lambda.id,
      aws_lambda_function.aws_events_crud.source_code_hash,
      # Community achievements (admin-managed cards)
      aws_lambda_function.achievements_crud.source_code_hash,
      # Badges (OB v2)
      aws_lambda_function.badges_crud.source_code_hash,
      aws_api_gateway_integration.ob2_issuer_get.id,
      aws_api_gateway_integration.ob2_badges_id_get.id,
      aws_api_gateway_integration.ob2_images_id_get.id,
      aws_api_gateway_integration.ob2_assertions_get.id,
      aws_api_gateway_integration.ob2_assertions_post.id,
      aws_api_gateway_integration.ob2_assert_id_get.id,
      aws_api_gateway_integration.ob2_verify_get.id,
      # OG proxy for social crawlers
      aws_api_gateway_integration.og_badge_get.id,
      # Badge definitions CRUD
      aws_api_gateway_integration.badges_get.id,
      aws_api_gateway_integration.badges_post.id,
      aws_api_gateway_integration.badges_id_get.id,
      aws_api_gateway_integration.badges_id_put.id,
      aws_api_gateway_integration.badges_id_delete.id,
      aws_api_gateway_integration.badges_id_award_post.id,
      aws_api_gateway_integration.badges_id_award_delete.id,
      aws_api_gateway_integration.badges_id_award_options.id,
      # Stats endpoint (lightweight home-page aggregate counts)
      aws_api_gateway_integration.stats_get_lambda.id,
      aws_api_gateway_integration.stats_options.id,
      aws_lambda_function.stats_crud.source_code_hash,
      # Kironomics (usage tracking + leaderboard)
      aws_api_gateway_integration.kironomics_any_lambda.id,
      aws_api_gateway_integration.kironomics_proxy_any_lambda.id,
      aws_lambda_function.kironomics_crud.source_code_hash,
      # Kiro University build-along campaign
      aws_api_gateway_integration.campaign_any_lambda.id,
      aws_api_gateway_integration.campaign_proxy_any_lambda.id,
      aws_lambda_function.campaign_crud.source_code_hash,
      # Circles (renamed from certification-groups): force redeploy so the
      # new /circles path + renamed Lambda go live on the stage.
      aws_api_gateway_integration.certification_groups_get_lambda.id,
      aws_api_gateway_integration.certification_groups_post_lambda.id,
      aws_api_gateway_integration.certification_groups_id_get_lambda.id,
      aws_api_gateway_integration.certification_groups_id_messages_post_lambda.id,
      aws_lambda_function.certifications_crud.source_code_hash,
      # Hackathons (teams, mentors, resources, submissions) behind a greedy proxy
      aws_api_gateway_integration.hackathons_any_lambda.id,
      aws_api_gateway_integration.hackathons_proxy_any_lambda.id,
      aws_lambda_function.hackathons_crud.source_code_hash,
      # Builder Center backfill (claimable articles) behind a greedy proxy
      aws_api_gateway_integration.builder_center_any_lambda.id,
      aws_api_gateway_integration.builder_center_proxy_any_lambda.id,
      aws_lambda_function.builder_center_crud.source_code_hash,
      # Social media calendar behind a greedy proxy
      aws_api_gateway_integration.social_proxy_any_lambda.id,
      aws_lambda_function.social_crud.source_code_hash,
    ]))
  }

  depends_on = [
    aws_api_gateway_integration.users_lambda,
    aws_api_gateway_integration.users_get_lambda,
    aws_api_gateway_integration.users_id_get_lambda,
    aws_api_gateway_integration.users_id_put_lambda,
    aws_api_gateway_integration.users_id_delete_lambda,
    aws_api_gateway_integration.meetup_verify_lambda,
    aws_api_gateway_integration.meetups_get_lambda,
    aws_api_gateway_integration.meetups_post_lambda,
    aws_api_gateway_integration.meetups_id_get_lambda,
    aws_api_gateway_integration.meetups_id_put_lambda,
    aws_api_gateway_integration.meetups_id_delete_lambda,
    aws_api_gateway_integration.meetups_id_publish_lambda,
    aws_api_gateway_integration.meetups_id_end_lambda,
    aws_api_gateway_integration.meetups_sync_meetup_lambda,
    aws_api_gateway_integration.meetups_sync_meetup_options_lambda,
    aws_api_gateway_integration_response.meetups_sync_meetup_options,
    aws_api_gateway_integration.meetups_id_photos_post_lambda,
    aws_api_gateway_integration.meetups_id_photos_delete_lambda,
    aws_api_gateway_integration.meetups_id_photos_options_lambda,
    aws_api_gateway_integration.meetups_id_report_post_lambda,
    aws_api_gateway_integration.meetups_id_report_options_lambda,
    aws_api_gateway_integration_response.meetups_id_report_post,
    aws_api_gateway_integration_response.meetups_id_report_options,
    aws_api_gateway_integration.meetups_id_register_lambda,
    aws_api_gateway_integration.meetups_id_participants_lambda,
    aws_api_gateway_integration.meetups_id_feedback_post_lambda,
    aws_api_gateway_integration.meetups_id_feedback_get_lambda,
    aws_api_gateway_integration.meetups_id_feedback_options_mock,
    aws_api_gateway_integration.meetups_id_feedback_me_get_lambda,
    aws_api_gateway_integration.meetups_id_feedback_me_options_mock,
    aws_api_gateway_integration.meetups_id_feedback_settings_patch_lambda,
    aws_api_gateway_integration.meetups_id_feedback_settings_options_mock,
    aws_api_gateway_integration.upload_lambda,
    aws_api_gateway_integration.upload_options_lambda,
    aws_api_gateway_integration.sprints_get_lambda,
    aws_api_gateway_integration.sprints_post_lambda,
    aws_api_gateway_integration.sprints_options_lambda,
    aws_api_gateway_integration.sprints_id_get_lambda,
    aws_api_gateway_integration.sprints_id_put_lambda,
    aws_api_gateway_integration.sprints_id_delete_lambda,
    aws_api_gateway_integration.sprints_id_options_lambda,
    aws_api_gateway_integration.sprints_id_sessions_lambda,
    aws_api_gateway_integration.sprints_id_sessions_options_lambda,
    aws_api_gateway_integration.sprints_id_sessions_sessionid_put_lambda,
    aws_api_gateway_integration.sprints_id_sessions_sessionid_delete_lambda,
    aws_api_gateway_integration.sprints_id_sessions_sessionid_options_lambda,
    aws_api_gateway_integration.sprints_id_sessions_sessionid_register_lambda,
    aws_api_gateway_integration.sprints_id_sessions_sessionid_register_options_lambda,
    aws_api_gateway_integration.sprints_id_register_lambda,
    aws_api_gateway_integration.sprints_id_register_options_lambda,
    aws_api_gateway_integration.sprints_id_submit_lambda,
    aws_api_gateway_integration.sprints_id_submit_options_lambda,
    aws_api_gateway_integration.sprints_id_submissions_submissionid_review_lambda,
    aws_api_gateway_integration.sprints_id_submissions_submissionid_review_options_lambda,
    aws_api_gateway_integration.sprints_id_forum_lambda,
    aws_api_gateway_integration.sprints_id_forum_options_lambda,
    aws_api_gateway_integration.sprints_id_forum_postid_reply_lambda,
    aws_api_gateway_integration.sprints_id_forum_postid_reply_options_lambda,
    aws_api_gateway_integration.discussions_get_lambda,
    aws_api_gateway_integration.discussions_post_lambda,
    aws_api_gateway_integration.discussions_options_lambda,
    aws_api_gateway_integration.discussions_id_get_lambda,
    aws_api_gateway_integration.discussions_id_put_lambda,
    aws_api_gateway_integration.discussions_id_delete_lambda,
    aws_api_gateway_integration.discussions_id_options_lambda,
    aws_api_gateway_integration.discussions_id_replies_post_lambda,
    aws_api_gateway_integration.discussions_id_replies_options_lambda,
    aws_api_gateway_integration.discussions_id_replies_replyid_put_lambda,
    aws_api_gateway_integration.discussions_id_replies_replyid_delete_lambda,
    aws_api_gateway_integration.discussions_id_replies_replyid_options_lambda,
    aws_api_gateway_integration.discussions_id_like_post_lambda,
    aws_api_gateway_integration.discussions_id_like_options_lambda,
    aws_api_gateway_integration.discussions_id_replies_like_post_lambda,
    aws_api_gateway_integration.discussions_id_replies_like_options_lambda,
    aws_api_gateway_integration.store_items_get_lambda,
    aws_api_gateway_integration.store_items_post_lambda,
    aws_api_gateway_integration.store_items_options_lambda,
    aws_api_gateway_integration.store_items_id_get_lambda,
    aws_api_gateway_integration.store_items_id_put_lambda,
    aws_api_gateway_integration.store_items_id_delete_lambda,
    aws_api_gateway_integration.store_items_id_options_lambda,
    aws_api_gateway_integration.store_items_id_redeem_post_lambda,
    aws_api_gateway_integration.store_items_id_redeem_options_lambda,
    aws_api_gateway_integration.store_orders_get_lambda,
    aws_api_gateway_integration.store_orders_post_lambda,
    aws_api_gateway_integration.store_orders_options_lambda,
    aws_api_gateway_integration.store_orders_id_get_lambda,
    aws_api_gateway_integration.store_orders_id_options_lambda,
    aws_api_gateway_integration.store_orders_id_status_patch_lambda,
    aws_api_gateway_integration.store_orders_id_status_options_lambda,
    aws_api_gateway_integration.store_orders_id_assign_code_patch_lambda,
    aws_api_gateway_integration.store_orders_id_assign_code_options_lambda,
    # User Roles integrations
    aws_api_gateway_integration.users_roles_get_lambda,
    aws_api_gateway_integration.users_roles_post_lambda,
    aws_api_gateway_integration.users_roles_options_lambda,
    aws_api_gateway_integration.users_id_roles_get_lambda,
    aws_api_gateway_integration.users_id_roles_options_lambda,
    aws_api_gateway_integration.users_roles_id_delete_lambda,
    aws_api_gateway_integration.users_roles_id_options_lambda,
    # Points integrations
    aws_api_gateway_integration.users_points_activities_get_lambda,
    aws_api_gateway_integration.users_points_activities_options_lambda,
    aws_api_gateway_integration.users_points_award_post_lambda,
    aws_api_gateway_integration.users_points_award_options_lambda,
    aws_api_gateway_integration.users_id_points_get_lambda,
    aws_api_gateway_integration.users_id_points_options_lambda,
    aws_api_gateway_integration.users_id_points_activities_get_lambda,
    aws_api_gateway_integration.users_id_points_activities_options_lambda,
    # Cloud Clubs integrations
    aws_api_gateway_integration.cloud_clubs_lambda,
    aws_api_gateway_integration.cloud_clubs_post_lambda,
    aws_api_gateway_integration.cloud_clubs_options,
    aws_api_gateway_integration.cloud_clubs_id_lambda,
    aws_api_gateway_integration.cloud_clubs_id_put_lambda,
    aws_api_gateway_integration.cloud_clubs_id_delete_lambda,
    aws_api_gateway_integration.cloud_clubs_id_options,
    aws_api_gateway_integration.cloud_clubs_id_tasks_post_lambda,
    aws_api_gateway_integration.cloud_clubs_id_tasks_options,
    aws_api_gateway_integration.cloud_clubs_id_tasks_taskid_put_lambda,
    aws_api_gateway_integration.cloud_clubs_id_tasks_taskid_delete_lambda,
    aws_api_gateway_integration.cloud_clubs_id_tasks_taskid_options,
    aws_api_gateway_integration.cloud_clubs_id_events_post_lambda,
    aws_api_gateway_integration.cloud_clubs_id_events_options,
    aws_api_gateway_integration.cloud_clubs_id_members_post_lambda,
    aws_api_gateway_integration.cloud_clubs_id_members_delete_lambda,
    aws_api_gateway_integration.cloud_clubs_id_members_options,
    aws_api_gateway_integration.cloud_clubs_id_assign_tasks_post_lambda,
    aws_api_gateway_integration.cloud_clubs_id_assign_tasks_options,
    aws_api_gateway_integration.cloud_clubs_id_tasks_taskid_submit_post_lambda,
    aws_api_gateway_integration.cloud_clubs_id_tasks_taskid_submit_options,
    aws_api_gateway_integration.cloud_clubs_submissions_get_lambda,
    aws_api_gateway_integration.cloud_clubs_submissions_options,
    aws_api_gateway_integration.cloud_clubs_submissions_id_review_post_lambda,
    aws_api_gateway_integration.cloud_clubs_submissions_id_review_options,
    aws_api_gateway_integration.cloud_clubs_tasks_get_lambda,
    aws_api_gateway_integration.cloud_clubs_tasks_post_lambda,
    aws_api_gateway_integration.cloud_clubs_tasks_options,
    aws_api_gateway_integration.cloud_clubs_tasks_id_put_lambda,
    aws_api_gateway_integration.cloud_clubs_tasks_id_delete_lambda,
    aws_api_gateway_integration.cloud_clubs_tasks_id_options,
    aws_api_gateway_integration_response.cloud_clubs_options,
    aws_api_gateway_integration_response.cloud_clubs_id_options,
    aws_api_gateway_integration_response.cloud_clubs_id_tasks_options,
    aws_api_gateway_integration_response.cloud_clubs_id_tasks_taskid_options,
    aws_api_gateway_integration_response.cloud_clubs_id_events_options,
    aws_api_gateway_integration_response.cloud_clubs_id_members_options,
    aws_api_gateway_integration_response.cloud_clubs_id_assign_tasks_options,
    aws_api_gateway_integration_response.cloud_clubs_id_tasks_taskid_submit_options,
    aws_api_gateway_integration_response.cloud_clubs_submissions_options,
    aws_api_gateway_integration_response.cloud_clubs_submissions_id_review_options,
    aws_api_gateway_integration_response.cloud_clubs_tasks_options,
    aws_api_gateway_integration_response.cloud_clubs_tasks_id_options,
    # Spotlight integrations
    aws_api_gateway_integration.spotlight_get_lambda,
    aws_api_gateway_integration.spotlight_post_lambda,
    aws_api_gateway_integration.spotlight_options_lambda,
    aws_api_gateway_integration.spotlight_id_get_lambda,
    aws_api_gateway_integration.spotlight_id_put_lambda,
    aws_api_gateway_integration.spotlight_id_delete_lambda,
    aws_api_gateway_integration.spotlight_id_options_lambda,
    aws_api_gateway_integration.spotlight_id_review_post_lambda,
    aws_api_gateway_integration.spotlight_id_review_options_lambda,
    aws_api_gateway_integration_response.spotlight_options,
    aws_api_gateway_integration_response.spotlight_id_options,
    aws_api_gateway_integration_response.spotlight_id_review_options,
    # AWS Events integrations
    aws_api_gateway_integration.aws_events_lambda,
    aws_api_gateway_integration.aws_events_options,
    aws_api_gateway_method_response.aws_events_options_200,
    aws_api_gateway_integration_response.aws_events_options,
    # Community achievements integrations
    aws_api_gateway_integration.achievements_lambda,
    aws_api_gateway_integration.achievements_options,
    aws_api_gateway_method_response.achievements_options_200,
    aws_api_gateway_integration_response.achievements_options,
    # Badges (OB v2) integrations
    aws_api_gateway_integration.ob2_issuer_get,
    aws_api_gateway_integration.ob2_issuer_options,
    aws_api_gateway_integration_response.ob2_issuer_options,
    aws_api_gateway_integration.ob2_badges_id_get,
    aws_api_gateway_integration.ob2_badges_id_options,
    aws_api_gateway_integration_response.ob2_badges_id_options,
    aws_api_gateway_integration.ob2_images_id_get,
    aws_api_gateway_integration.ob2_images_id_options,
    aws_api_gateway_integration_response.ob2_images_id_options,
    aws_api_gateway_integration.ob2_assertions_get,
    aws_api_gateway_integration.ob2_assertions_post,
    aws_api_gateway_integration.ob2_assertions_options,
    aws_api_gateway_integration_response.ob2_assertions_options,
    aws_api_gateway_integration.ob2_assert_id_get,
    aws_api_gateway_integration.ob2_assert_id_options,
    aws_api_gateway_integration_response.ob2_assert_id_options,
    aws_api_gateway_integration.ob2_verify_get,
    aws_api_gateway_integration.ob2_verify_options,
    aws_api_gateway_integration_response.ob2_verify_options,
    # OG proxy
    aws_api_gateway_integration.og_badge_get,
    aws_api_gateway_integration.og_badge_options,
    aws_api_gateway_integration_response.og_badge_options,
    # Badge definitions CRUD
    aws_api_gateway_integration.badges_get,
    aws_api_gateway_integration.badges_post,
    aws_api_gateway_integration.badges_options,
    aws_api_gateway_integration_response.badges_options,
    aws_api_gateway_integration.badges_id_get,
    aws_api_gateway_integration.badges_id_put,
    aws_api_gateway_integration.badges_id_delete,
    aws_api_gateway_integration.badges_id_award_post,
    aws_api_gateway_integration.badges_id_award_delete,
    aws_api_gateway_integration_response.badges_id_award_options,
    aws_api_gateway_integration.badges_id_options,
    aws_api_gateway_integration_response.badges_id_options,
    # Stats endpoint
    aws_api_gateway_integration.stats_get_lambda,
    aws_api_gateway_integration.stats_options,
    aws_api_gateway_integration_response.stats_options,
    # Kironomics
    aws_api_gateway_integration.kironomics_any_lambda,
    aws_api_gateway_integration.kironomics_proxy_any_lambda,
    # Kiro University build-along campaign
    aws_api_gateway_integration.campaign_any_lambda,
    aws_api_gateway_integration.campaign_proxy_any_lambda,
    # Hackathons
    aws_api_gateway_integration.hackathons_any_lambda,
    aws_api_gateway_integration.hackathons_proxy_any_lambda,
    # Builder Center backfill
    aws_api_gateway_integration.builder_center_any_lambda,
    aws_api_gateway_integration.builder_center_proxy_any_lambda,
    # Social media calendar
    aws_api_gateway_integration.social_proxy_any_lambda,
  ]

  rest_api_id = aws_api_gateway_rest_api.api.id
  stage_name  = var.environment

  # Put the new release live before removing the old one. Otherwise each deploy
  # deletes the stage first, which takes the API offline and drops its throttle.
  lifecycle {
    create_before_destroy = true
  }
}

# Throttle every method on the stage. Without it the only limit was the
# account-wide default (10,000 req/s), so one script could run up Lambda and
# DynamoDB costs or starve real members. These limits sit far above the
# site's normal traffic; raise them before a large live event if needed.
resource "aws_api_gateway_method_settings" "throttle" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  stage_name  = aws_api_gateway_deployment.api.stage_name
  method_path = "*/*"

  settings {
    throttling_rate_limit  = 100
    throttling_burst_limit = 200
  }
}

# Cognito User Pool
resource "aws_cognito_user_pool" "user_pool" {
  name = "${var.project_name}-user-pool"

  # Sign-in configuration
  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]

  # Password policy
  password_policy {
    minimum_length    = 8
    require_lowercase = true
    require_numbers   = true
    require_symbols   = true
    require_uppercase = true
  }

  # Schema attributes
  schema {
    name                = "email"
    attribute_data_type = "String"
    required            = true
    mutable             = true
  }

  schema {
    name                = "name"
    attribute_data_type = "String"
    required            = true
    mutable             = true
  }

  # Email configuration
  email_configuration {
    email_sending_account = "DEVELOPER"
    source_arn            = "arn:aws:ses:us-east-1:333105300941:identity/awsugmdu.in"
    from_email_address    = "info@awsugmdu.in"
  }

  # Tags
  tags = {
    Name = "${var.project_name}-user-pool"
  }
}

# Cognito User Pool Client
resource "aws_cognito_user_pool_client" "web_client" {
  name         = "${var.project_name}-web-client"
  user_pool_id = aws_cognito_user_pool.user_pool.id

  generate_secret = false

  # OAuth settings
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["email", "openid", "profile"]
  allowed_oauth_flows_user_pool_client = true

  callback_urls = var.allowed_cors_origins
  logout_urls   = var.allowed_cors_origins

  # Token validity - using Cognito defaults (1 hour for access/id tokens, 30 days for refresh)
  # If you need custom values, uncomment and use duration format like "60m" or "1h"
  # access_token_validity  = "60m"
  # id_token_validity      = "60m"
  # refresh_token_validity = "720h"  # 30 days

  # Prevent user existence errors
  prevent_user_existence_errors = "ENABLED"
}

# CloudFront Distribution for Profile Photos
resource "aws_cloudfront_origin_access_identity" "profile_photos" {
  comment = "OAI for ${var.project_name} profile photos"
}

resource "aws_cloudfront_distribution" "profile_photos" {
  enabled         = true
  is_ipv6_enabled = true
  comment         = "${var.project_name} Profile Photos CDN"
  price_class     = "PriceClass_100"

  origin {
    domain_name = aws_s3_bucket.profile_photos.bucket_regional_domain_name
    origin_id   = "S3-${aws_s3_bucket.profile_photos.id}"

    s3_origin_config {
      origin_access_identity = aws_cloudfront_origin_access_identity.profile_photos.cloudfront_access_identity_path
    }
  }

  default_cache_behavior {
    allowed_methods  = ["GET", "HEAD", "OPTIONS"]
    cached_methods   = ["GET", "HEAD", "OPTIONS"]
    target_origin_id = "S3-${aws_s3_bucket.profile_photos.id}"

    forwarded_values {
      query_string = false
      headers      = ["Origin", "Access-Control-Request-Headers", "Access-Control-Request-Method"]

      cookies {
        forward = "none"
      }
    }

    viewer_protocol_policy = "redirect-to-https"
    min_ttl                = 0
    default_ttl            = 86400
    max_ttl                = 31536000
    compress               = true
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }

  tags = {
    Name = "${var.project_name}-profile-photos-cdn"
  }
}

# Update S3 bucket policy to allow CloudFront
resource "aws_s3_bucket_policy" "profile_photos_cloudfront" {
  bucket = aws_s3_bucket.profile_photos.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "CloudFrontReadGetObject"
        Effect = "Allow"
        Principal = {
          AWS = aws_cloudfront_origin_access_identity.profile_photos.iam_arn
        }
        Action   = "s3:GetObject"
        Resource = "${aws_s3_bucket.profile_photos.arn}/*"
      },
      {
        Sid       = "PublicReadGetObject"
        Effect    = "Allow"
        Principal = "*"
        Action    = "s3:GetObject"
        Resource  = "${aws_s3_bucket.profile_photos.arn}/*"
      }
    ]
  })
}

# CloudFront Distribution for Meetup Posters
resource "aws_cloudfront_origin_access_identity" "meetup_posters" {
  comment = "OAI for ${var.project_name} meetup posters"
}

resource "aws_cloudfront_distribution" "meetup_posters" {
  enabled         = true
  is_ipv6_enabled = true
  comment         = "${var.project_name} Meetup Posters CDN"
  price_class     = "PriceClass_100"

  origin {
    domain_name = aws_s3_bucket.meetup_posters.bucket_regional_domain_name
    origin_id   = "S3-${aws_s3_bucket.meetup_posters.id}"

    s3_origin_config {
      origin_access_identity = aws_cloudfront_origin_access_identity.meetup_posters.cloudfront_access_identity_path
    }
  }

  default_cache_behavior {
    allowed_methods  = ["GET", "HEAD", "OPTIONS"]
    cached_methods   = ["GET", "HEAD", "OPTIONS"]
    target_origin_id = "S3-${aws_s3_bucket.meetup_posters.id}"

    forwarded_values {
      query_string = false
      headers      = ["Origin", "Access-Control-Request-Headers", "Access-Control-Request-Method"]

      cookies {
        forward = "none"
      }
    }

    viewer_protocol_policy = "redirect-to-https"
    min_ttl                = 0
    default_ttl            = 86400
    max_ttl                = 31536000
    compress               = true
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }

  tags = {
    Name = "${var.project_name}-meetup-posters-cdn"
  }
}

# Update S3 bucket policy to allow CloudFront
resource "aws_s3_bucket_policy" "meetup_posters_cloudfront" {
  bucket = aws_s3_bucket.meetup_posters.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "CloudFrontReadGetObject"
        Effect = "Allow"
        Principal = {
          AWS = aws_cloudfront_origin_access_identity.meetup_posters.iam_arn
        }
        Action   = "s3:GetObject"
        Resource = "${aws_s3_bucket.meetup_posters.arn}/*"
      },
      {
        Sid       = "PublicReadGetObject"
        Effect    = "Allow"
        Principal = "*"
        Action    = "s3:GetObject"
        Resource  = "${aws_s3_bucket.meetup_posters.arn}/*"
      }
    ]
  })
}

# Outputs
output "cognito_user_pool_id" {
  description = "Cognito User Pool ID"
  value       = aws_cognito_user_pool.user_pool.id
}

output "cognito_user_pool_client_id" {
  description = "Cognito User Pool Client ID"
  value       = aws_cognito_user_pool_client.web_client.id
}

output "dynamodb_table_name" {
  description = "DynamoDB Table Name"
  value       = aws_dynamodb_table.users.name
}

output "dynamodb_meetups_table_name" {
  description = "DynamoDB Meetups Table Name"
  value       = aws_dynamodb_table.meetups.name
}

output "s3_bucket_name" {
  description = "S3 Bucket Name for Profile Photos"
  value       = aws_s3_bucket.profile_photos.id
}

output "s3_meetup_posters_bucket_name" {
  description = "S3 Bucket Name for Meetup Posters"
  value       = aws_s3_bucket.meetup_posters.id
}

output "api_gateway_url" {
  description = "API Gateway URL"
  value       = "https://${aws_api_gateway_rest_api.api.id}.execute-api.${var.aws_region}.amazonaws.com/${var.environment}"
}

output "cloudfront_profile_photos_domain" {
  description = "CloudFront domain for profile photos"
  value       = aws_cloudfront_distribution.profile_photos.domain_name
}

output "cloudfront_meetup_posters_domain" {
  description = "CloudFront domain for meetup posters"
  value       = aws_cloudfront_distribution.meetup_posters.domain_name
}

output "lambda_user_profile_creation_arn" {
  description = "User Profile Creation Lambda ARN"
  value       = aws_lambda_function.user_profile_creation.arn
}

output "lambda_meetup_verification_arn" {
  description = "Meetup Verification Lambda ARN"
  value       = aws_lambda_function.meetup_verification.arn
}

output "lambda_meetups_crud_arn" {
  description = "Meetups CRUD Lambda ARN"
  value       = aws_lambda_function.meetups_crud.arn
}

output "dynamodb_sprints_table_name" {
  description = "DynamoDB Sprints Table Name"
  value       = aws_dynamodb_table.sprints.name
}

output "lambda_sprints_crud_arn" {
  description = "Sprints CRUD Lambda ARN"
  value       = aws_lambda_function.sprints_crud.arn
}

output "lambda_users_crud_arn" {
  description = "Users CRUD Lambda ARN"
  value       = aws_lambda_function.users_crud.arn
}
