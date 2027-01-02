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

  # State lives in S3: versioned, encrypted and locked, one bucket per account.
  # The bucket's name comes from backend/<environment>.hcl. To move the state
  # that used to sit in this folder, run scripts/bootstrap-state.sh once.
  backend "s3" {}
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

variable "app_url" {
  description = "Address of the site, used in emails and links"
  type        = string
  default     = "https://www.awsugmdu.in"
}

variable "email_from" {
  description = "Verified SES address that emails are sent from"
  type        = string
  default     = "info@awsugmdu.in"
}

variable "sign_up_email_from_ses" {
  description = "Send sign-up codes from email_from, whose domain must be verified in SES. False uses Cognito's own sender (50 a day), enough for staging."
  type        = bool
  default     = true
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

  attribute {
    name = "leaderboard"
    type = "S"
  }

  attribute {
    name = "points"
    type = "N"
  }

  attribute {
    name = "profileSlug"
    type = "S"
  }

  global_secondary_index {
    name            = "email-index"
    hash_key        = "email"
    projection_type = "ALL"
  }

  # Members in order of points, read a page at a time.
  global_secondary_index {
    name            = "leaderboard-index"
    hash_key        = "leaderboard"
    range_key       = "points"
    projection_type = "ALL"
  }

  # Finds a public profile or badge page from its link.
  global_secondary_index {
    name            = "slug-index"
    hash_key        = "profileSlug"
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

# Lambda: Meetup Verification
resource "aws_lambda_function" "meetup_verification" {
  filename         = data.archive_file.meetup_verification.output_path
  function_name    = "${var.project_name}-meetup-verification"
  role             = aws_iam_role.lambda["meetup-verification"].arn
  handler          = "index.handler"
  source_code_hash = data.archive_file.meetup_verification.output_base64sha256
  runtime          = local.node_runtime
  memory_size      = local.api_memory
  publish          = true
  timeout          = 30

  environment {
    variables = local.lambda_env["meetup-verification"]
  }

  tags = {
    Name = "${var.project_name}-meetup-verification"
  }

  depends_on = [aws_iam_role_policy.lambda]
}

# Lambda: Meetups CRUD
resource "aws_lambda_function" "meetups_crud" {
  filename         = data.archive_file.meetups_crud.output_path
  function_name    = "${var.project_name}-meetups-crud"
  role             = aws_iam_role.lambda["meetups-crud"].arn
  handler          = "index.handler"
  source_code_hash = data.archive_file.meetups_crud.output_base64sha256
  runtime          = local.node_runtime
  memory_size      = local.api_memory
  publish          = true
  timeout          = 30

  environment {
    variables = merge(local.lambda_env["meetups-crud"], {
      # Posters copied from Meetup by "Sync from Meetup" (meetup-sync.js)
      MEETUP_POSTERS_BUCKET            = aws_s3_bucket.meetup_posters.id
      CLOUDFRONT_MEETUP_POSTERS_DOMAIN = aws_cloudfront_distribution.meetup_posters.domain_name
      SES_FROM_EMAIL                   = var.email_from
      APP_URL                          = var.app_url
    })
  }

  tags = {
    Name = "${var.project_name}-meetups-crud"
  }

  depends_on = [aws_iam_role_policy.lambda]
}

# Lambda: S3 Upload (Presigned URL Generator)
resource "aws_lambda_function" "s3_upload" {
  filename         = data.archive_file.s3_upload.output_path
  function_name    = "${var.project_name}-s3-upload"
  role             = aws_iam_role.lambda["s3-upload"].arn
  handler          = "index.handler"
  source_code_hash = data.archive_file.s3_upload.output_base64sha256
  runtime          = local.node_runtime
  memory_size      = local.api_memory
  publish          = true
  timeout          = 30

  environment {
    variables = merge(local.lambda_env["s3-upload"], {
      MEETUP_POSTERS_BUCKET            = aws_s3_bucket.meetup_posters.id
      PROFILE_PHOTOS_BUCKET            = aws_s3_bucket.profile_photos.id
      CLOUDFRONT_PROFILE_PHOTOS_DOMAIN = aws_cloudfront_distribution.profile_photos.domain_name
      CLOUDFRONT_MEETUP_POSTERS_DOMAIN = aws_cloudfront_distribution.meetup_posters.domain_name
      BADGE_IMAGES_BUCKET              = aws_s3_bucket.badge_images.id
    })
  }

  tags = {
    Name = "${var.project_name}-s3-upload"
  }

  depends_on = [aws_iam_role_policy.lambda]
}

# Lambda: Sprints CRUD
resource "aws_lambda_function" "sprints_crud" {
  filename         = data.archive_file.sprints_crud.output_path
  function_name    = "${var.project_name}-sprints-crud"
  role             = aws_iam_role.lambda["sprints-crud"].arn
  handler          = "index.handler"
  source_code_hash = data.archive_file.sprints_crud.output_base64sha256
  runtime          = local.node_runtime
  memory_size      = local.api_memory
  publish          = true
  timeout          = 30

  environment {
    variables = merge(local.lambda_env["sprints-crud"], {
      SES_FROM_EMAIL = var.email_from
      APP_URL        = var.app_url
    })
  }

  tags = {
    Name = "${var.project_name}-sprints-crud"
  }

  depends_on = [aws_iam_role_policy.lambda]
}

# Lambda: Users CRUD
resource "aws_lambda_function" "users_crud" {
  filename         = data.archive_file.users_crud.output_path
  function_name    = "${var.project_name}-users-crud"
  role             = aws_iam_role.lambda["users-crud"].arn
  handler          = "index.handler"
  source_code_hash = data.archive_file.users_crud.output_base64sha256
  runtime          = local.node_runtime
  publish          = true
  # Deleting an account visits every table, and carries on after the API stops
  # waiting at 29 seconds.
  timeout = 120
  # Some reads unpack the whole users table, and CPU share grows with memory.
  memory_size = local.api_memory

  environment {
    variables = merge(local.lambda_env["users-crud"], {
      PROFILE_PHOTOS_BUCKET            = aws_s3_bucket.profile_photos.id
      CLOUDFRONT_PROFILE_PHOTOS_DOMAIN = aws_cloudfront_distribution.profile_photos.domain_name
      CLOUDFRONT_MEETUP_POSTERS_DOMAIN = aws_cloudfront_distribution.meetup_posters.domain_name
      MEETUP_POSTERS_BUCKET            = aws_s3_bucket.meetup_posters.id
    })
  }

  tags = {
    Name = "${var.project_name}-users-crud"
  }

  depends_on = [aws_iam_role_policy.lambda]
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
  uri                     = aws_lambda_alias.live["users-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "users_get_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.users.id
  http_method = aws_api_gateway_method.users_get.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["users-crud"].invoke_arn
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
    "method.response.header.Access-Control-Max-Age"       = true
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
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}

resource "aws_api_gateway_integration" "users_id_get_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.users_id.id
  http_method = aws_api_gateway_method.users_id_get.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["users-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "users_id_put_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.users_id.id
  http_method = aws_api_gateway_method.users_id_put.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["users-crud"].invoke_arn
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
    "method.response.header.Access-Control-Max-Age"       = true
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
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}

resource "aws_api_gateway_integration" "users_id_delete_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.users_id.id
  http_method = aws_api_gateway_method.users_id_delete.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["users-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "meetup_verify_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetup_verify.id
  http_method = aws_api_gateway_method.meetup_verify_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["meetup-verification"].invoke_arn
}

# Meetups CRUD Integrations
resource "aws_api_gateway_integration" "meetups_get_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups.id
  http_method = aws_api_gateway_method.meetups_get.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["meetups-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "meetups_post_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups.id
  http_method = aws_api_gateway_method.meetups_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["meetups-crud"].invoke_arn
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
    "method.response.header.Access-Control-Max-Age"       = true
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
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}

resource "aws_api_gateway_integration" "meetups_id_get_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id.id
  http_method = aws_api_gateway_method.meetups_id_get.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["meetups-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "meetups_id_put_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id.id
  http_method = aws_api_gateway_method.meetups_id_put.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["meetups-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "meetups_id_delete_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id.id
  http_method = aws_api_gateway_method.meetups_id_delete.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["meetups-crud"].invoke_arn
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
    "method.response.header.Access-Control-Max-Age"       = true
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
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}

resource "aws_api_gateway_integration" "meetups_id_publish_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_publish.id
  http_method = aws_api_gateway_method.meetups_id_publish_patch.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["meetups-crud"].invoke_arn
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
    "method.response.header.Access-Control-Max-Age"       = true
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
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}

resource "aws_api_gateway_integration" "meetups_id_end_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_end.id
  http_method = aws_api_gateway_method.meetups_id_end_patch.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["meetups-crud"].invoke_arn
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
    "method.response.header.Access-Control-Max-Age"       = true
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
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}

# Photos integrations
resource "aws_api_gateway_integration" "meetups_id_photos_post_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_photos.id
  http_method = aws_api_gateway_method.meetups_id_photos_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["meetups-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "meetups_id_photos_delete_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_photos.id
  http_method = aws_api_gateway_method.meetups_id_photos_delete.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["meetups-crud"].invoke_arn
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
    "method.response.header.Access-Control-Max-Age"       = true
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
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}

# Report integrations
resource "aws_api_gateway_integration" "meetups_id_report_post_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_report.id
  http_method = aws_api_gateway_method.meetups_id_report_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["meetups-crud"].invoke_arn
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
    "method.response.header.Access-Control-Max-Age"       = true
  }
}

resource "aws_api_gateway_method_response" "meetups_id_report_post_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_report.id
  http_method = aws_api_gateway_method.meetups_id_report_post.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Origin"  = true
    "method.response.header.Access-Control-Max-Age"       = true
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
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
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
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}

resource "aws_api_gateway_integration" "meetups_id_register_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_register.id
  http_method = aws_api_gateway_method.meetups_id_register_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["meetups-crud"].invoke_arn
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
    "method.response.header.Access-Control-Max-Age"       = true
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
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}

# Participants endpoint integrations
resource "aws_api_gateway_integration" "meetups_id_participants_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_participants.id
  http_method = aws_api_gateway_method.meetups_id_participants_get.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["meetups-crud"].invoke_arn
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
    "method.response.header.Access-Control-Max-Age"       = true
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
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}

# Mark Attendance endpoint integrations
resource "aws_api_gateway_integration" "meetups_id_mark_attendance_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_id_mark_attendance.id
  http_method = aws_api_gateway_method.meetups_id_mark_attendance_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["meetups-crud"].invoke_arn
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
    "method.response.header.Access-Control-Max-Age"       = true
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
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}

resource "aws_api_gateway_integration" "upload_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.upload.id
  http_method = aws_api_gateway_method.upload_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["s3-upload"].invoke_arn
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
    "method.response.header.Access-Control-Max-Age"       = true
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
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}

# Sprints CRUD Integrations
resource "aws_api_gateway_integration" "sprints_get_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints.id
  http_method = aws_api_gateway_method.sprints_get.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "sprints_post_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints.id
  http_method = aws_api_gateway_method.sprints_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "sprints_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints.id
  http_method = aws_api_gateway_method.sprints_options.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_get_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id.id
  http_method = aws_api_gateway_method.sprints_id_get.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_put_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id.id
  http_method = aws_api_gateway_method.sprints_id_put.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_delete_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id.id
  http_method = aws_api_gateway_method.sprints_id_delete.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id.id
  http_method = aws_api_gateway_method.sprints_id_options.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_sessions_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_sessions.id
  http_method = aws_api_gateway_method.sprints_id_sessions_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_sessions_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_sessions.id
  http_method = aws_api_gateway_method.sprints_id_sessions_options.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_sessions_sessionid_put_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_sessions_sessionid.id
  http_method = aws_api_gateway_method.sprints_id_sessions_sessionid_put.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_sessions_sessionid_delete_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_sessions_sessionid.id
  http_method = aws_api_gateway_method.sprints_id_sessions_sessionid_delete.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_sessions_sessionid_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_sessions_sessionid.id
  http_method = aws_api_gateway_method.sprints_id_sessions_sessionid_options.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_sessions_sessionid_register_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_sessions_sessionid_register.id
  http_method = aws_api_gateway_method.sprints_id_sessions_sessionid_register_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_sessions_sessionid_register_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_sessions_sessionid_register.id
  http_method = aws_api_gateway_method.sprints_id_sessions_sessionid_register_options.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_register_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_register.id
  http_method = aws_api_gateway_method.sprints_id_register_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_register_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_register.id
  http_method = aws_api_gateway_method.sprints_id_register_options.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_submit_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_submit.id
  http_method = aws_api_gateway_method.sprints_id_submit_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_submit_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_submit.id
  http_method = aws_api_gateway_method.sprints_id_submit_options.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_submissions_submissionid_review_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_submissions_submissionid_review.id
  http_method = aws_api_gateway_method.sprints_id_submissions_submissionid_review_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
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
    "method.response.header.Access-Control-Max-Age"       = true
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
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }

  depends_on = [aws_api_gateway_integration.sprints_id_submissions_submissionid_review_options_lambda]
}

resource "aws_api_gateway_integration" "sprints_id_forum_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_forum.id
  http_method = aws_api_gateway_method.sprints_id_forum_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_forum_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_forum.id
  http_method = aws_api_gateway_method.sprints_id_forum_options.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_forum_postid_reply_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_forum_postid_reply.id
  http_method = aws_api_gateway_method.sprints_id_forum_postid_reply_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "sprints_id_forum_postid_reply_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.sprints_id_forum_postid_reply.id
  http_method = aws_api_gateway_method.sprints_id_forum_postid_reply_options.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["sprints-crud"].invoke_arn
}

# Lambda Permissions for API Gateway
resource "aws_lambda_permission" "api_users" {
  statement_id  = "AllowExecutionFromAPIGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.users_crud.function_name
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
  # Release the API whenever anything it is made of changes.
  triggers = {
    redeployment = sha1(join("", [for f in sort(fileset(path.module, "*.tf")) : filesha1("${path.module}/${f}")]))
  }

  # Everything that has to exist before a release. CI fails if a route is
  # missing from this list (lambda/test/access.test.js).
  depends_on = [
    aws_lambda_permission.api_live,
    aws_api_gateway_gateway_response.errors,
    aws_api_gateway_integration.achievements_lambda,
    aws_api_gateway_integration.achievements_options,
    aws_api_gateway_integration.aws_events_lambda,
    aws_api_gateway_integration.aws_events_options,
    aws_api_gateway_integration.badges_get,
    aws_api_gateway_integration.badges_id_award_delete,
    aws_api_gateway_integration.badges_id_award_options,
    aws_api_gateway_integration.badges_id_award_post,
    aws_api_gateway_integration.badges_id_delete,
    aws_api_gateway_integration.badges_id_get,
    aws_api_gateway_integration.badges_id_options,
    aws_api_gateway_integration.badges_id_put,
    aws_api_gateway_integration.badges_options,
    aws_api_gateway_integration.badges_post,
    aws_api_gateway_integration.builder_center_any_lambda,
    aws_api_gateway_integration.builder_center_proxy_any_lambda,
    aws_api_gateway_integration.campaign_any_lambda,
    aws_api_gateway_integration.campaign_proxy_any_lambda,
    aws_api_gateway_integration.certification_groups_get_lambda,
    aws_api_gateway_integration.certification_groups_id_delete_lambda,
    aws_api_gateway_integration.certification_groups_id_get_lambda,
    aws_api_gateway_integration.certification_groups_id_join_options_lambda,
    aws_api_gateway_integration.certification_groups_id_join_post_lambda,
    aws_api_gateway_integration.certification_groups_id_leave_options_lambda,
    aws_api_gateway_integration.certification_groups_id_leave_post_lambda,
    aws_api_gateway_integration.certification_groups_id_messages_messageid_delete_lambda,
    aws_api_gateway_integration.certification_groups_id_messages_messageid_like_options_lambda,
    aws_api_gateway_integration.certification_groups_id_messages_messageid_like_post_lambda,
    aws_api_gateway_integration.certification_groups_id_messages_messageid_options_lambda,
    aws_api_gateway_integration.certification_groups_id_messages_messageid_put_lambda,
    aws_api_gateway_integration.certification_groups_id_messages_messageid_replies_options_lambda,
    aws_api_gateway_integration.certification_groups_id_messages_messageid_replies_post_lambda,
    aws_api_gateway_integration.certification_groups_id_messages_messageid_replies_replyid_delete_lambda,
    aws_api_gateway_integration.certification_groups_id_messages_messageid_replies_replyid_like_options_lambda,
    aws_api_gateway_integration.certification_groups_id_messages_messageid_replies_replyid_like_post_lambda,
    aws_api_gateway_integration.certification_groups_id_messages_messageid_replies_replyid_options_lambda,
    aws_api_gateway_integration.certification_groups_id_messages_messageid_replies_replyid_put_lambda,
    aws_api_gateway_integration.certification_groups_id_messages_options_lambda,
    aws_api_gateway_integration.certification_groups_id_messages_post_lambda,
    aws_api_gateway_integration.certification_groups_id_options_lambda,
    aws_api_gateway_integration.certification_groups_id_put_lambda,
    aws_api_gateway_integration.certification_groups_id_sessions_options_lambda,
    aws_api_gateway_integration.certification_groups_id_sessions_post_lambda,
    aws_api_gateway_integration.certification_groups_id_sessions_sessionid_delete_lambda,
    aws_api_gateway_integration.certification_groups_id_sessions_sessionid_options_lambda,
    aws_api_gateway_integration.certification_groups_id_sessions_sessionid_put_lambda,
    aws_api_gateway_integration.certification_groups_options_lambda,
    aws_api_gateway_integration.certification_groups_post_lambda,
    aws_api_gateway_integration.cloud_clubs_id_assign_tasks_options,
    aws_api_gateway_integration.cloud_clubs_id_assign_tasks_post_lambda,
    aws_api_gateway_integration.cloud_clubs_id_delete_lambda,
    aws_api_gateway_integration.cloud_clubs_id_events_options,
    aws_api_gateway_integration.cloud_clubs_id_events_post_lambda,
    aws_api_gateway_integration.cloud_clubs_id_lambda,
    aws_api_gateway_integration.cloud_clubs_id_members_delete_lambda,
    aws_api_gateway_integration.cloud_clubs_id_members_options,
    aws_api_gateway_integration.cloud_clubs_id_members_post_lambda,
    aws_api_gateway_integration.cloud_clubs_id_options,
    aws_api_gateway_integration.cloud_clubs_id_put_lambda,
    aws_api_gateway_integration.cloud_clubs_id_tasks_options,
    aws_api_gateway_integration.cloud_clubs_id_tasks_post_lambda,
    aws_api_gateway_integration.cloud_clubs_id_tasks_taskid_delete_lambda,
    aws_api_gateway_integration.cloud_clubs_id_tasks_taskid_options,
    aws_api_gateway_integration.cloud_clubs_id_tasks_taskid_put_lambda,
    aws_api_gateway_integration.cloud_clubs_id_tasks_taskid_submit_options,
    aws_api_gateway_integration.cloud_clubs_id_tasks_taskid_submit_post_lambda,
    aws_api_gateway_integration.cloud_clubs_lambda,
    aws_api_gateway_integration.cloud_clubs_options,
    aws_api_gateway_integration.cloud_clubs_post_lambda,
    aws_api_gateway_integration.cloud_clubs_submissions_get_lambda,
    aws_api_gateway_integration.cloud_clubs_submissions_id_review_options,
    aws_api_gateway_integration.cloud_clubs_submissions_id_review_post_lambda,
    aws_api_gateway_integration.cloud_clubs_submissions_options,
    aws_api_gateway_integration.cloud_clubs_tasks_get_lambda,
    aws_api_gateway_integration.cloud_clubs_tasks_id_delete_lambda,
    aws_api_gateway_integration.cloud_clubs_tasks_id_options,
    aws_api_gateway_integration.cloud_clubs_tasks_id_put_lambda,
    aws_api_gateway_integration.cloud_clubs_tasks_options,
    aws_api_gateway_integration.cloud_clubs_tasks_post_lambda,
    aws_api_gateway_integration.colleges_id_assign_tasks_options,
    aws_api_gateway_integration.colleges_id_assign_tasks_post_lambda,
    aws_api_gateway_integration.colleges_id_delete_lambda,
    aws_api_gateway_integration.colleges_id_events_options,
    aws_api_gateway_integration.colleges_id_events_post_lambda,
    aws_api_gateway_integration.colleges_id_lambda,
    aws_api_gateway_integration.colleges_id_members_delete_lambda,
    aws_api_gateway_integration.colleges_id_members_options,
    aws_api_gateway_integration.colleges_id_members_post_lambda,
    aws_api_gateway_integration.colleges_id_options,
    aws_api_gateway_integration.colleges_id_put_lambda,
    aws_api_gateway_integration.colleges_id_tasks_options,
    aws_api_gateway_integration.colleges_id_tasks_post_lambda,
    aws_api_gateway_integration.colleges_id_tasks_taskid_delete_lambda,
    aws_api_gateway_integration.colleges_id_tasks_taskid_options,
    aws_api_gateway_integration.colleges_id_tasks_taskid_put_lambda,
    aws_api_gateway_integration.colleges_id_tasks_taskid_submit_options,
    aws_api_gateway_integration.colleges_id_tasks_taskid_submit_post_lambda,
    aws_api_gateway_integration.colleges_lambda,
    aws_api_gateway_integration.colleges_options,
    aws_api_gateway_integration.colleges_post_lambda,
    aws_api_gateway_integration.colleges_submissions_get_lambda,
    aws_api_gateway_integration.colleges_submissions_id_review_options,
    aws_api_gateway_integration.colleges_submissions_id_review_post_lambda,
    aws_api_gateway_integration.colleges_submissions_options,
    aws_api_gateway_integration.colleges_tasks_get_lambda,
    aws_api_gateway_integration.colleges_tasks_id_delete_lambda,
    aws_api_gateway_integration.colleges_tasks_id_options,
    aws_api_gateway_integration.colleges_tasks_id_put_lambda,
    aws_api_gateway_integration.colleges_tasks_options,
    aws_api_gateway_integration.colleges_tasks_post_lambda,
    aws_api_gateway_integration.discussions_get_lambda,
    aws_api_gateway_integration.discussions_id_delete_lambda,
    aws_api_gateway_integration.discussions_id_get_lambda,
    aws_api_gateway_integration.discussions_id_like_options_lambda,
    aws_api_gateway_integration.discussions_id_like_post_lambda,
    aws_api_gateway_integration.discussions_id_options_lambda,
    aws_api_gateway_integration.discussions_id_put_lambda,
    aws_api_gateway_integration.discussions_id_replies_like_options_lambda,
    aws_api_gateway_integration.discussions_id_replies_like_post_lambda,
    aws_api_gateway_integration.discussions_id_replies_options_lambda,
    aws_api_gateway_integration.discussions_id_replies_post_lambda,
    aws_api_gateway_integration.discussions_id_replies_replyid_delete_lambda,
    aws_api_gateway_integration.discussions_id_replies_replyid_options_lambda,
    aws_api_gateway_integration.discussions_id_replies_replyid_put_lambda,
    aws_api_gateway_integration.discussions_options_lambda,
    aws_api_gateway_integration.discussions_post_lambda,
    aws_api_gateway_integration.hackathons_any_lambda,
    aws_api_gateway_integration.hackathons_proxy_any_lambda,
    aws_api_gateway_integration.kironomics_any_lambda,
    aws_api_gateway_integration.kironomics_proxy_any_lambda,
    aws_api_gateway_integration.meetup_verify_lambda,
    aws_api_gateway_integration.meetups_get_lambda,
    aws_api_gateway_integration.meetups_id_delete_lambda,
    aws_api_gateway_integration.meetups_id_end_lambda,
    aws_api_gateway_integration.meetups_id_end_options_lambda,
    aws_api_gateway_integration.meetups_id_feedback_get_lambda,
    aws_api_gateway_integration.meetups_id_feedback_me_get_lambda,
    aws_api_gateway_integration.meetups_id_feedback_me_options_mock,
    aws_api_gateway_integration.meetups_id_feedback_options_mock,
    aws_api_gateway_integration.meetups_id_feedback_post_lambda,
    aws_api_gateway_integration.meetups_id_feedback_settings_options_mock,
    aws_api_gateway_integration.meetups_id_feedback_settings_patch_lambda,
    aws_api_gateway_integration.meetups_id_get_lambda,
    aws_api_gateway_integration.meetups_id_invite_speaker_options_lambda,
    aws_api_gateway_integration.meetups_id_invite_speaker_post_lambda,
    aws_api_gateway_integration.meetups_id_mark_attendance_lambda,
    aws_api_gateway_integration.meetups_id_mark_attendance_options_lambda,
    aws_api_gateway_integration.meetups_id_options_lambda,
    aws_api_gateway_integration.meetups_id_participants_lambda,
    aws_api_gateway_integration.meetups_id_participants_options_lambda,
    aws_api_gateway_integration.meetups_id_photos_delete_lambda,
    aws_api_gateway_integration.meetups_id_photos_options_lambda,
    aws_api_gateway_integration.meetups_id_photos_post_lambda,
    aws_api_gateway_integration.meetups_id_publish_lambda,
    aws_api_gateway_integration.meetups_id_publish_options_lambda,
    aws_api_gateway_integration.meetups_id_put_lambda,
    aws_api_gateway_integration.meetups_id_register_lambda,
    aws_api_gateway_integration.meetups_id_register_options_lambda,
    aws_api_gateway_integration.meetups_id_report_options_lambda,
    aws_api_gateway_integration.meetups_id_report_post_lambda,
    aws_api_gateway_integration.meetups_id_speaker_invite_token_get_lambda,
    aws_api_gateway_integration.meetups_id_speaker_invite_token_options_lambda,
    aws_api_gateway_integration.meetups_id_speaker_invite_token_post_lambda,
    aws_api_gateway_integration.meetups_options_lambda,
    aws_api_gateway_integration.meetups_post_lambda,
    aws_api_gateway_integration.meetups_sync_meetup_lambda,
    aws_api_gateway_integration.meetups_sync_meetup_options_lambda,
    aws_api_gateway_integration.ob2_assert_id_get,
    aws_api_gateway_integration.ob2_assert_id_options,
    aws_api_gateway_integration.ob2_assertions_get,
    aws_api_gateway_integration.ob2_assertions_options,
    aws_api_gateway_integration.ob2_assertions_post,
    aws_api_gateway_integration.ob2_badges_id_get,
    aws_api_gateway_integration.ob2_badges_id_options,
    aws_api_gateway_integration.ob2_images_id_get,
    aws_api_gateway_integration.ob2_images_id_options,
    aws_api_gateway_integration.ob2_issuer_get,
    aws_api_gateway_integration.ob2_issuer_options,
    aws_api_gateway_integration.ob2_verify_get,
    aws_api_gateway_integration.ob2_verify_options,
    aws_api_gateway_integration.og_badge_get,
    aws_api_gateway_integration.og_badge_options,
    aws_api_gateway_integration.social_proxy_any_lambda,
    aws_api_gateway_integration.spotlight_get_lambda,
    aws_api_gateway_integration.spotlight_id_delete_lambda,
    aws_api_gateway_integration.spotlight_id_get_lambda,
    aws_api_gateway_integration.spotlight_id_options_lambda,
    aws_api_gateway_integration.spotlight_id_put_lambda,
    aws_api_gateway_integration.spotlight_id_review_options_lambda,
    aws_api_gateway_integration.spotlight_id_review_post_lambda,
    aws_api_gateway_integration.spotlight_options_lambda,
    aws_api_gateway_integration.spotlight_post_lambda,
    aws_api_gateway_integration.sprints_get_lambda,
    aws_api_gateway_integration.sprints_id_delete_lambda,
    aws_api_gateway_integration.sprints_id_forum_lambda,
    aws_api_gateway_integration.sprints_id_forum_options_lambda,
    aws_api_gateway_integration.sprints_id_forum_postid_reply_lambda,
    aws_api_gateway_integration.sprints_id_forum_postid_reply_options_lambda,
    aws_api_gateway_integration.sprints_id_get_lambda,
    aws_api_gateway_integration.sprints_id_options_lambda,
    aws_api_gateway_integration.sprints_id_put_lambda,
    aws_api_gateway_integration.sprints_id_register_lambda,
    aws_api_gateway_integration.sprints_id_register_options_lambda,
    aws_api_gateway_integration.sprints_id_sessions_lambda,
    aws_api_gateway_integration.sprints_id_sessions_options_lambda,
    aws_api_gateway_integration.sprints_id_sessions_sessionid_delete_lambda,
    aws_api_gateway_integration.sprints_id_sessions_sessionid_options_lambda,
    aws_api_gateway_integration.sprints_id_sessions_sessionid_put_lambda,
    aws_api_gateway_integration.sprints_id_sessions_sessionid_register_lambda,
    aws_api_gateway_integration.sprints_id_sessions_sessionid_register_options_lambda,
    aws_api_gateway_integration.sprints_id_submissions_submissionid_review_lambda,
    aws_api_gateway_integration.sprints_id_submissions_submissionid_review_options_lambda,
    aws_api_gateway_integration.sprints_id_submit_lambda,
    aws_api_gateway_integration.sprints_id_submit_options_lambda,
    aws_api_gateway_integration.sprints_options_lambda,
    aws_api_gateway_integration.sprints_post_lambda,
    aws_api_gateway_integration.stats_get_lambda,
    aws_api_gateway_integration.stats_options,
    aws_api_gateway_integration.store_items_get_lambda,
    aws_api_gateway_integration.store_items_id_delete_lambda,
    aws_api_gateway_integration.store_items_id_get_lambda,
    aws_api_gateway_integration.store_items_id_options_lambda,
    aws_api_gateway_integration.store_items_id_put_lambda,
    aws_api_gateway_integration.store_items_id_redeem_options_lambda,
    aws_api_gateway_integration.store_items_id_redeem_post_lambda,
    aws_api_gateway_integration.store_items_options_lambda,
    aws_api_gateway_integration.store_items_post_lambda,
    aws_api_gateway_integration.store_orders_get_lambda,
    aws_api_gateway_integration.store_orders_id_assign_code_options_lambda,
    aws_api_gateway_integration.store_orders_id_assign_code_patch_lambda,
    aws_api_gateway_integration.store_orders_id_get_lambda,
    aws_api_gateway_integration.store_orders_id_options_lambda,
    aws_api_gateway_integration.store_orders_id_status_options_lambda,
    aws_api_gateway_integration.store_orders_id_status_patch_lambda,
    aws_api_gateway_integration.store_orders_options_lambda,
    aws_api_gateway_integration.store_orders_post_lambda,
    aws_api_gateway_integration.upload_lambda,
    aws_api_gateway_integration.upload_options_lambda,
    aws_api_gateway_integration.users_get_lambda,
    aws_api_gateway_integration.users_id_delete_lambda,
    aws_api_gateway_integration.users_id_get_lambda,
    aws_api_gateway_integration.users_id_options_lambda,
    aws_api_gateway_integration.users_id_points_activities_get_lambda,
    aws_api_gateway_integration.users_id_points_activities_options_lambda,
    aws_api_gateway_integration.users_id_points_get_lambda,
    aws_api_gateway_integration.users_id_points_options_lambda,
    aws_api_gateway_integration.users_id_put_lambda,
    aws_api_gateway_integration.users_id_roles_get_lambda,
    aws_api_gateway_integration.users_id_roles_options_lambda,
    aws_api_gateway_integration.users_lambda,
    aws_api_gateway_integration.users_options_lambda,
    aws_api_gateway_integration.users_points_activities_get_lambda,
    aws_api_gateway_integration.users_points_activities_options_lambda,
    aws_api_gateway_integration.users_points_award_options_lambda,
    aws_api_gateway_integration.users_points_award_post_lambda,
    aws_api_gateway_integration.users_roles_get_lambda,
    aws_api_gateway_integration.users_roles_id_delete_lambda,
    aws_api_gateway_integration.users_roles_id_options_lambda,
    aws_api_gateway_integration.users_roles_options_lambda,
    aws_api_gateway_integration.users_roles_post_lambda,
    aws_api_gateway_integration_response.achievements_options,
    aws_api_gateway_integration_response.aws_events_options,
    aws_api_gateway_integration_response.badges_id_award_options,
    aws_api_gateway_integration_response.badges_id_options,
    aws_api_gateway_integration_response.badges_options,
    aws_api_gateway_integration_response.certification_groups_id_join_options,
    aws_api_gateway_integration_response.certification_groups_id_leave_options,
    aws_api_gateway_integration_response.certification_groups_id_messages_messageid_like_options,
    aws_api_gateway_integration_response.certification_groups_id_messages_messageid_options,
    aws_api_gateway_integration_response.certification_groups_id_messages_messageid_replies_options,
    aws_api_gateway_integration_response.certification_groups_id_messages_messageid_replies_replyid_like_options,
    aws_api_gateway_integration_response.certification_groups_id_messages_messageid_replies_replyid_options,
    aws_api_gateway_integration_response.certification_groups_id_messages_options,
    aws_api_gateway_integration_response.certification_groups_id_options,
    aws_api_gateway_integration_response.certification_groups_id_sessions_options,
    aws_api_gateway_integration_response.certification_groups_id_sessions_sessionid_options,
    aws_api_gateway_integration_response.certification_groups_options,
    aws_api_gateway_integration_response.cloud_clubs_id_assign_tasks_options,
    aws_api_gateway_integration_response.cloud_clubs_id_events_options,
    aws_api_gateway_integration_response.cloud_clubs_id_members_options,
    aws_api_gateway_integration_response.cloud_clubs_id_options,
    aws_api_gateway_integration_response.cloud_clubs_id_tasks_options,
    aws_api_gateway_integration_response.cloud_clubs_id_tasks_taskid_options,
    aws_api_gateway_integration_response.cloud_clubs_id_tasks_taskid_submit_options,
    aws_api_gateway_integration_response.cloud_clubs_options,
    aws_api_gateway_integration_response.cloud_clubs_submissions_id_review_options,
    aws_api_gateway_integration_response.cloud_clubs_submissions_options,
    aws_api_gateway_integration_response.cloud_clubs_tasks_id_options,
    aws_api_gateway_integration_response.cloud_clubs_tasks_options,
    aws_api_gateway_integration_response.colleges_id_assign_tasks_options,
    aws_api_gateway_integration_response.colleges_id_events_options,
    aws_api_gateway_integration_response.colleges_id_members_options,
    aws_api_gateway_integration_response.colleges_id_options,
    aws_api_gateway_integration_response.colleges_id_tasks_options,
    aws_api_gateway_integration_response.colleges_id_tasks_taskid_options,
    aws_api_gateway_integration_response.colleges_id_tasks_taskid_submit_options,
    aws_api_gateway_integration_response.colleges_options,
    aws_api_gateway_integration_response.colleges_submissions_id_review_options,
    aws_api_gateway_integration_response.colleges_submissions_options,
    aws_api_gateway_integration_response.colleges_tasks_id_options,
    aws_api_gateway_integration_response.colleges_tasks_options,
    aws_api_gateway_integration_response.discussions_id_like_options,
    aws_api_gateway_integration_response.discussions_id_options,
    aws_api_gateway_integration_response.discussions_id_replies_like_options,
    aws_api_gateway_integration_response.discussions_id_replies_options,
    aws_api_gateway_integration_response.discussions_id_replies_replyid_options,
    aws_api_gateway_integration_response.discussions_options,
    aws_api_gateway_integration_response.meetups_id_end_options,
    aws_api_gateway_integration_response.meetups_id_feedback_me_options,
    aws_api_gateway_integration_response.meetups_id_feedback_options,
    aws_api_gateway_integration_response.meetups_id_feedback_settings_options,
    aws_api_gateway_integration_response.meetups_id_invite_speaker_options,
    aws_api_gateway_integration_response.meetups_id_mark_attendance_options,
    aws_api_gateway_integration_response.meetups_id_options,
    aws_api_gateway_integration_response.meetups_id_participants_options,
    aws_api_gateway_integration_response.meetups_id_photos_options,
    aws_api_gateway_integration_response.meetups_id_publish_options,
    aws_api_gateway_integration_response.meetups_id_register_options,
    aws_api_gateway_integration_response.meetups_id_report_options,
    aws_api_gateway_integration_response.meetups_id_report_post,
    aws_api_gateway_integration_response.meetups_id_speaker_invite_token_options,
    aws_api_gateway_integration_response.meetups_options,
    aws_api_gateway_integration_response.meetups_sync_meetup_options,
    aws_api_gateway_integration_response.ob2_assert_id_options,
    aws_api_gateway_integration_response.ob2_assertions_options,
    aws_api_gateway_integration_response.ob2_badges_id_options,
    aws_api_gateway_integration_response.ob2_images_id_options,
    aws_api_gateway_integration_response.ob2_issuer_options,
    aws_api_gateway_integration_response.ob2_verify_options,
    aws_api_gateway_integration_response.og_badge_options,
    aws_api_gateway_integration_response.spotlight_id_options,
    aws_api_gateway_integration_response.spotlight_id_review_options,
    aws_api_gateway_integration_response.spotlight_options,
    aws_api_gateway_integration_response.sprints_id_submissions_submissionid_review_options,
    aws_api_gateway_integration_response.stats_options,
    aws_api_gateway_integration_response.store_items_id_options,
    aws_api_gateway_integration_response.store_items_id_redeem_options,
    aws_api_gateway_integration_response.store_items_options,
    aws_api_gateway_integration_response.store_orders_id_assign_code_options,
    aws_api_gateway_integration_response.store_orders_id_options,
    aws_api_gateway_integration_response.store_orders_id_status_options,
    aws_api_gateway_integration_response.store_orders_options,
    aws_api_gateway_integration_response.upload_options,
    aws_api_gateway_integration_response.users_id_options,
    aws_api_gateway_integration_response.users_options,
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
    email_sending_account = var.sign_up_email_from_ses ? "DEVELOPER" : "COGNITO_DEFAULT"
    source_arn            = var.sign_up_email_from_ses ? "arn:aws:ses:${data.aws_region.current.name}:${data.aws_caller_identity.current.account_id}:identity/${split("@", var.email_from)[1]}" : null
    from_email_address    = var.sign_up_email_from_ses ? var.email_from : null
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
  price_class     = "PriceClass_200" # includes India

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

  # A new bucket refuses this policy until its own access settings are in place.
  depends_on = [aws_s3_bucket_public_access_block.profile_photos]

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
  price_class     = "PriceClass_200" # includes India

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

  # A new bucket refuses this policy until its own access settings are in place.
  depends_on = [aws_s3_bucket_public_access_block.meetup_posters]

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
