# ==========================================
# The role every function used to share. Nothing here uses it after the first
# deploy with access.tf, but it has to outlast that deploy: Terraform would
# otherwise take the permissions away before the functions have moved.
#
# Delete this file in a later deploy, once the new roles have been working.
# ==========================================

resource "aws_iam_policy" "achievements_dynamodb_access" {
  name        = "AchievementsDynamoDBAccess_${var.environment}"
  description = "IAM policy for Achievements Lambda to access its DynamoDB table"

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "dynamodb:PutItem",
          "dynamodb:GetItem",
          "dynamodb:Scan",
          "dynamodb:Query",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem"
        ]
        Resource = [
          aws_dynamodb_table.achievements.arn
        ]
      }
    ]
  })
}

resource "aws_iam_role_policy_attachment" "achievements_dynamodb_attach" {
  role       = aws_iam_role.lambda_execution.name
  policy_arn = aws_iam_policy.achievements_dynamodb_access.arn
}

resource "aws_iam_policy" "aws_events_dynamodb_access" {
  name        = "AWSEventsDynamoDBAccess_${var.environment}"
  description = "IAM policy for AWS Events Lambda to access DynamoDB tables"

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "dynamodb:PutItem",
          "dynamodb:GetItem",
          "dynamodb:Scan",
          "dynamodb:Query",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem"
        ]
        Resource = [
          aws_dynamodb_table.aws_events.arn,
          aws_dynamodb_table.aws_event_submissions.arn,
          "${aws_dynamodb_table.aws_event_submissions.arn}/index/*",
          aws_dynamodb_table.users.arn
        ]
      }
    ]
  })
}

resource "aws_iam_role_policy_attachment" "aws_events_dynamodb_attach" {
  role       = aws_iam_role.lambda_execution.name
  policy_arn = aws_iam_policy.aws_events_dynamodb_access.arn
}

resource "aws_iam_role_policy" "upload_badge_images_s3" {
  name = "${var.project_name}-upload-badge-images-s3"
  role = aws_iam_role.lambda_execution.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:GetObject"]
        Resource = "${aws_s3_bucket.badge_images.arn}/*"
      },
      {
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = aws_s3_bucket.badge_images.arn
      }
    ]
  })
}

resource "aws_iam_role_policy" "badges_dynamodb" {
  name = "${var.project_name}-badges-dynamodb"
  role = aws_iam_role.lambda_execution.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = [
        "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem",
        "dynamodb:DeleteItem", "dynamodb:Query", "dynamodb:Scan",
      ]
      Resource = [
        aws_dynamodb_table.ob2_assertions.arn,
        "${aws_dynamodb_table.ob2_assertions.arn}/index/*",
        aws_dynamodb_table.badges.arn,
        "${aws_dynamodb_table.badges.arn}/index/*",
      ]
    }]
  })
}

resource "aws_iam_role_policy" "lambda_builder_content" {
  name = "${var.project_name}-lambda-builder-content-policy"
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
          "dynamodb:BatchWriteItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Query",
          "dynamodb:Scan",
          "dynamodb:ConditionCheckItem",
        ]
        Resource = [
          aws_dynamodb_table.builder_content.arn,
          aws_dynamodb_table.builder_feed.arn,
        ]
      },
      {
        # The admin's "Run sync now" starts the sync, and a sync that runs out
        # of time hands over to a fresh run of itself.
        Effect   = "Allow"
        Action   = ["lambda:InvokeFunction"]
        Resource = [aws_lambda_function.builder_center_sync.arn]
      },
    ]
  })
}

resource "aws_iam_role_policy" "lambda_campaign" {
  name = "${var.project_name}-lambda-campaign-policy"
  role = aws_iam_role.lambda_execution.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "dynamodb:PutItem",
          "dynamodb:GetItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Query",
          "dynamodb:Scan",
        ]
        Resource = [
          aws_dynamodb_table.campaign_participation.arn,
          "${aws_dynamodb_table.campaign_participation.arn}/index/*",
          aws_dynamodb_table.campaign_setup_codes.arn,
          # Needed to mint a Kironomics identity for a first-time participant
          # and to hand back an existing token during code claim.
          aws_dynamodb_table.kironomics.arn,
          "${aws_dynamodb_table.kironomics.arn}/index/*",
        ]
      },
      {
        # Display names and admin role checks, and UpdateItem to add a claimed
        # prize coupon's points (handleClaimPrize, in a transaction).
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem"]
        Resource = [aws_dynamodb_table.users.arn]
      },
      {
        # A prize is claimed as a store order for the winner's prize item:
        # read the items, take one from stock, write the order.
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Scan", "dynamodb:UpdateItem"]
        Resource = [aws_dynamodb_table.store_items.arn]
      },
      {
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem"]
        Resource = [aws_dynamodb_table.orders.arn]
      },
    ]
  })
}

resource "aws_iam_role_policy" "lambda_certifications_dynamodb" {
  name = "${var.project_name}-lambda-certifications-dynamodb-policy"
  role = aws_iam_role.lambda_execution.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "dynamodb:PutItem",
          "dynamodb:GetItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Query",
          "dynamodb:Scan"
        ]
        Resource = [
          aws_dynamodb_table.certification_groups.arn,
          "${aws_dynamodb_table.certification_groups.arn}/index/*"
        ]
      }
    ]
  })
}

resource "aws_iam_role_policy" "lambda_cloud_clubs_dynamodb" {
  name = "${var.project_name}-lambda-cloud_clubs-dynamodb-policy"
  role = aws_iam_role.lambda_execution.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "dynamodb:PutItem",
          "dynamodb:GetItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Query",
          "dynamodb:Scan"
        ]
        Resource = [
          aws_dynamodb_table.cloud_clubs.arn,
          "${aws_dynamodb_table.cloud_clubs.arn}/index/*"
        ]
      }
    ]
  })
}

resource "aws_iam_role_policy" "lambda_colleges_dynamodb" {
  name = "${var.project_name}-lambda-colleges-dynamodb-policy"
  role = aws_iam_role.lambda_execution.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "dynamodb:PutItem",
          "dynamodb:GetItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Query",
          "dynamodb:Scan"
        ]
        Resource = [
          aws_dynamodb_table.colleges.arn,
          "${aws_dynamodb_table.colleges.arn}/index/*"
        ]
      }
    ]
  })
}

resource "aws_iam_role_policy" "lambda_discussions_dynamodb" {
  name = "${var.project_name}-lambda-discussions-dynamodb-policy"
  role = aws_iam_role.lambda_execution.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "dynamodb:PutItem",
          "dynamodb:GetItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Query",
          "dynamodb:Scan"
        ]
        Resource = [
          aws_dynamodb_table.discussions.arn,
          "${aws_dynamodb_table.discussions.arn}/index/*"
        ]
      }
    ]
  })
}

resource "aws_iam_role_policy" "lambda_hackathons" {
  name = "${var.project_name}-lambda-hackathons-policy"
  role = aws_iam_role.lambda_execution.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "dynamodb:PutItem",
          "dynamodb:GetItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Query",
          "dynamodb:Scan",
        ]
        Resource = [
          aws_dynamodb_table.hackathons.arn,
          "${aws_dynamodb_table.hackathons.arn}/index/*",
          aws_dynamodb_table.hackathon_teams.arn,
          "${aws_dynamodb_table.hackathon_teams.arn}/index/*",
          aws_dynamodb_table.hackathon_submissions.arn,
          "${aws_dynamodb_table.hackathon_submissions.arn}/index/*",
          aws_dynamodb_table.hackathon_api_keys.arn,
        ]
      },
      {
        # Users: read to resolve the caller's role and look up invitees by email;
        # update to credit points, redeemablePoints and the point-activity trail
        # when a submission is approved (and to reverse them if it's revised).
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem",
          "dynamodb:Query",
          "dynamodb:UpdateItem",
        ]
        Resource = [
          aws_dynamodb_table.users.arn,
          "${aws_dynamodb_table.users.arn}/index/*",
        ]
      },
      {
        # Meetups: read to find events linked to a hackathon, and update only to
        # clear meetup.hackathonId when that hackathon is deleted.
        Effect = "Allow"
        Action = [
          "dynamodb:Scan",
          "dynamodb:UpdateItem",
        ]
        Resource = [aws_dynamodb_table.meetups.arn]
      },
      {
        # Sprints: a hackathon that runs under a sprint mirrors its participants
        # into that sprint's registeredUsers. Read to re-derive the participant
        # count, update to append. No delete, no write to any other attribute.
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem",
          "dynamodb:UpdateItem",
        ]
        Resource = [aws_dynamodb_table.sprints.arn]
      },
      {
        Effect = "Allow"
        Action = [
          "ses:SendEmail",
          "ses:SendRawEmail",
        ]
        Resource = "*"
      },
    ]
  })
}

resource "aws_iam_role_policy" "lambda_kironomics_dynamodb" {
  name = "${var.project_name}-lambda-kironomics-dynamodb-policy"
  role = aws_iam_role.lambda_execution.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "dynamodb:PutItem",
          "dynamodb:GetItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Query",
          "dynamodb:Scan",
        ]
        Resource = [
          aws_dynamodb_table.kironomics.arn,
          "${aws_dynamodb_table.kironomics.arn}/index/*",
        ]
      }
    ]
  })
}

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

resource "aws_iam_role_policy_attachment" "lambda_basic" {
  role       = aws_iam_role.lambda_execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "lambda_meetup_feedback" {
  name = "${var.project_name}-lambda-meetup-feedback-policy"
  role = aws_iam_role.lambda_execution.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "dynamodb:PutItem",
          "dynamodb:GetItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Query",
          "dynamodb:Scan"
        ]
        Resource = [
          aws_dynamodb_table.meetup_feedback.arn,
          "${aws_dynamodb_table.meetup_feedback.arn}/index/*"
        ]
      }
    ]
  })
}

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

resource "aws_iam_role_policy" "lambda_store_dynamodb" {
  name = "${var.project_name}-lambda-store-dynamodb-policy"
  role = aws_iam_role.lambda_execution.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "dynamodb:PutItem",
          "dynamodb:GetItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Query",
          "dynamodb:Scan"
        ]
        Resource = [
          aws_dynamodb_table.store_items.arn,
          "${aws_dynamodb_table.store_items.arn}/index/*",
          aws_dynamodb_table.orders.arn,
          "${aws_dynamodb_table.orders.arn}/index/*"
        ]
      },
      {
        Effect = "Allow"
        Action = [
          "ses:SendEmail",
          "ses:SendRawEmail"
        ]
        Resource = "*"
      }
    ]
  })
}
