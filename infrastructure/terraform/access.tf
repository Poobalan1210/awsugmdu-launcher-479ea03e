# ==========================================
# What each Lambda may touch
#
# Every function has its own role, allowed to use only the tables, buckets and
# services listed for it here. The same list gives the function its table names
# (local.lambda_env), so a table it can see is always one it can use.
#
#   "write"  read and change    "read"  read only
#
# circle-digest and social-agent, which call AI services, define their own roles
# in circle-digest.tf and social-agent.tf. builder-center-sync runs the
# builder-center-crud code and shares its role.
# ==========================================
locals {
  node_runtime = "nodejs22.x"

  # MB. Lambda gives a function processing power in proportion to its memory,
  # and at the default 128 every request spent seconds just reading its data.
  api_memory = 1024

  tables = {
    users                  = { env = "USERS_TABLE_NAME", table = aws_dynamodb_table.users }
    points_ledger          = { env = "POINTS_LEDGER_TABLE_NAME", table = aws_dynamodb_table.points_ledger }
    registrations          = { env = "REGISTRATIONS_TABLE_NAME", table = aws_dynamodb_table.registrations }
    community_posts        = { env = "COMMUNITY_POSTS_TABLE_NAME", table = aws_dynamodb_table.community_posts }
    sprint_submissions     = { env = "SPRINT_SUBMISSIONS_TABLE_NAME", table = aws_dynamodb_table.sprint_submissions }
    account_deletions      = { env = "ACCOUNT_DELETIONS_TABLE_NAME", table = aws_dynamodb_table.account_deletions }
    meetups                = { env = "MEETUPS_TABLE_NAME", table = aws_dynamodb_table.meetups }
    meetup_feedback        = { env = "MEETUP_FEEDBACK_TABLE_NAME", table = aws_dynamodb_table.meetup_feedback }
    sprints                = { env = "SPRINTS_TABLE_NAME", table = aws_dynamodb_table.sprints }
    circles                = { env = "CERTIFICATION_GROUPS_TABLE_NAME", table = aws_dynamodb_table.certification_groups }
    colleges               = { env = "COLLEGES_TABLE_NAME", table = aws_dynamodb_table.colleges }
    cloud_clubs            = { env = "CLOUD_CLUBS_TABLE_NAME", table = aws_dynamodb_table.cloud_clubs }
    discussions            = { env = "DISCUSSIONS_TABLE_NAME", table = aws_dynamodb_table.discussions }
    spotlight              = { env = "SPOTLIGHT_TABLE_NAME", table = aws_dynamodb_table.spotlight }
    store_items            = { env = "STORE_ITEMS_TABLE_NAME", table = aws_dynamodb_table.store_items }
    orders                 = { env = "ORDERS_TABLE_NAME", table = aws_dynamodb_table.orders }
    badges                 = { env = "BADGES_TABLE", table = aws_dynamodb_table.badges }
    assertions             = { env = "ASSERTIONS_TABLE", table = aws_dynamodb_table.ob2_assertions }
    achievements           = { env = "ACHIEVEMENTS_TABLE_NAME", table = aws_dynamodb_table.achievements }
    aws_events             = { env = "AWS_EVENTS_TABLE_NAME", table = aws_dynamodb_table.aws_events }
    aws_event_submissions  = { env = "AWS_EVENT_SUBMISSIONS_TABLE_NAME", table = aws_dynamodb_table.aws_event_submissions }
    hackathons             = { env = "HACKATHONS_TABLE_NAME", table = aws_dynamodb_table.hackathons }
    hackathon_teams        = { env = "HACKATHON_TEAMS_TABLE_NAME", table = aws_dynamodb_table.hackathon_teams }
    hackathon_submissions  = { env = "HACKATHON_SUBMISSIONS_TABLE_NAME", table = aws_dynamodb_table.hackathon_submissions }
    hackathon_api_keys     = { env = "HACKATHON_API_KEYS_TABLE_NAME", table = aws_dynamodb_table.hackathon_api_keys }
    builder_content        = { env = "BUILDER_CONTENT_TABLE_NAME", table = aws_dynamodb_table.builder_content }
    builder_feed           = { env = "BUILDER_FEED_TABLE_NAME", table = aws_dynamodb_table.builder_feed }
    kironomics             = { env = "KIRONOMICS_TABLE_NAME", table = aws_dynamodb_table.kironomics }
    campaign_participation = { env = "PARTICIPATION_TABLE_NAME", table = aws_dynamodb_table.campaign_participation }
    campaign_setup_codes   = { env = "SETUP_CODES_TABLE_NAME", table = aws_dynamodb_table.campaign_setup_codes }
    social_posts           = { env = "SOCIAL_POSTS_TABLE_NAME", table = aws_dynamodb_table.social_posts }
  }

  lambda_access = {
    "achievements-crud" = { tables = { achievements = "write", users = "read" } }
    "aws-events-crud"   = { tables = { aws_events = "write", aws_event_submissions = "write", users = "write", points_ledger = "write" }, email = true }
    "badges-crud"       = { tables = { badges = "write", assertions = "write", users = "write" }, email = true }
    "builder-center-crud" = {
      tables = { builder_content = "write", builder_feed = "write", users = "write", points_ledger = "write",
      sprints = "read", sprint_submissions = "read", spotlight = "read" }
      # "Run sync now", and a sync that hands over to a fresh run of itself.
      invokes = ["builder-center-sync"]
    }
    "campaign-crud" = {
      # A prize is claimed as a store order; colleges and clubs name members' groups.
      tables = { campaign_participation = "write", campaign_setup_codes = "write", kironomics = "write", users = "write", points_ledger = "write",
      store_items = "write", orders = "write", colleges = "read", cloud_clubs = "read" }
      email = true
    }
    "circles-crud"     = { tables = { circles = "write", community_posts = "write", registrations = "write", users = "read" } }
    "cloud-clubs-crud" = { tables = { cloud_clubs = "write", users = "write" }, email = true }
    "colleges-crud"    = { tables = { colleges = "write", users = "write" }, email = true }
    "discussions-crud" = { tables = { discussions = "write", users = "read" } }
    "hackathons-crud" = {
      # Participants are also added to the hackathon's sprint, and a deleted
      # hackathon is unlinked from its meetups.
      tables = { hackathons = "write", hackathon_teams = "write", hackathon_submissions = "write", hackathon_api_keys = "write",
      users = "write", points_ledger = "write", registrations = "write", sprints = "write", meetups = "write" }
      email = true
    }
    "kironomics-crud"     = { tables = { kironomics = "write", users = "read" } }
    "meetup-reminder"     = { tables = { users = "write" }, email = true }
    "meetup-verification" = { tables = { users = "read" } }
    "meetups-crud" = {
      tables = { meetups = "write", meetup_feedback = "write", registrations = "write", users = "write", points_ledger = "write", colleges = "write" }
      email  = true
      # Posters copied by "Sync from Meetup".
      files = { "s3:PutObject" = [aws_s3_bucket.meetup_posters.arn] }
    }
    "points-crud" = { tables = { users = "write", points_ledger = "write" } }
    "s3-upload" = {
      tables = { users = "read" }
      files  = { "s3:PutObject" = [aws_s3_bucket.profile_photos.arn, aws_s3_bucket.meetup_posters.arn, aws_s3_bucket.badge_images.arn] }
    }
    "social-crud"     = { tables = { social_posts = "write", users = "read" }, email = true, invokes = ["social-agent"] }
    "spotlight-crud"  = { tables = { spotlight = "write", users = "write", points_ledger = "write" }, email = true }
    "sprints-crud"    = { tables = { sprints = "write", registrations = "write", community_posts = "write", sprint_submissions = "write", users = "write", points_ledger = "write" }, email = true }
    "stats-crud"      = { tables = { users = "read", meetups = "read", sprints = "read" } }
    "store-crud"      = { tables = { store_items = "write", orders = "write", users = "write", points_ledger = "write" }, email = true }
    "user-roles-crud" = { tables = { users = "write" } }
    "users-crud" = {
      # Deleting an account removes the member from everywhere they appear.
      tables = {
        users                  = "write", account_deletions = "write", points_ledger = "write", registrations = "write", community_posts = "write",
        sprint_submissions     = "write", meetups = "write", meetup_feedback = "write", sprints = "write", circles = "write", colleges = "write",
        cloud_clubs            = "write", discussions = "write", spotlight = "write", orders = "write", assertions = "write", aws_event_submissions = "write",
        hackathons             = "write", hackathon_teams = "write", hackathon_submissions = "write", builder_content = "write", kironomics = "write",
        campaign_participation = "write",
      }
      files          = { "s3:DeleteObject" = [aws_s3_bucket.profile_photos.arn, aws_s3_bucket.meetup_posters.arn] }
      deletes_logins = true
    }
  }

  # Every function's settings: how to check a sign-in, how far each data move
  # has got (data-moves.tf), and the names of the tables it may use.
  lambda_env = {
    for name, access in local.lambda_access : name => merge(
      {
        COGNITO_USER_POOL_ID = aws_cognito_user_pool.user_pool.id
        COGNITO_CLIENT_ID    = aws_cognito_user_pool_client.web_client.id
        ADMIN_EMAILS         = var.admin_emails
        # Changes from a deleted account are refused (lambda/shared/access.js).
        ACCOUNT_DELETIONS_TABLE_NAME = aws_dynamodb_table.account_deletions.name
      },
      local.data_move_env,
      { for key, _ in access.tables : local.tables[key].env => local.tables[key].table.name },
    )
  }

  read_actions  = ["dynamodb:GetItem", "dynamodb:BatchGetItem", "dynamodb:Query", "dynamodb:Scan"]
  write_actions = ["dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:BatchWriteItem", "dynamodb:ConditionCheckItem"]

  function_arn_prefix = "arn:aws:lambda:${data.aws_region.current.name}:${data.aws_caller_identity.current.account_id}:function:${var.project_name}-"
}

resource "aws_iam_role" "lambda" {
  for_each = local.lambda_access
  name     = "${var.project_name}-${each.key}-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "lambda" {
  for_each = local.lambda_access
  name     = "${var.project_name}-${each.key}-policy"
  role     = aws_iam_role.lambda[each.key].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat(
      [
        {
          Effect   = "Allow"
          Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
          Resource = "arn:aws:logs:*:${data.aws_caller_identity.current.account_id}:*"
        },
        {
          Effect   = "Allow"
          Action   = local.read_actions
          Resource = flatten([for key, _ in each.value.tables : [local.tables[key].table.arn, "${local.tables[key].table.arn}/index/*"]])
        },
        {
          Effect   = "Allow"
          Action   = "dynamodb:GetItem"
          Resource = aws_dynamodb_table.account_deletions.arn
        },
      ],
      contains(values(each.value.tables), "write") ? [{
        Effect   = "Allow"
        Action   = local.write_actions
        Resource = [for key, use in each.value.tables : local.tables[key].table.arn if use == "write"]
      }] : [],
      [for action, buckets in try(each.value.files, {}) : {
        Effect   = "Allow"
        Action   = action
        Resource = [for arn in buckets : "${arn}/*"]
      }],
      [for name in try(each.value.invokes, []) : {
        Effect   = "Allow"
        Action   = "lambda:InvokeFunction"
        Resource = ["${local.function_arn_prefix}${name}", "${local.function_arn_prefix}${name}:*"]
      }],
      try(each.value.email, false) ? [{
        Effect    = "Allow"
        Action    = ["ses:SendEmail", "ses:SendRawEmail"]
        Resource  = "*"
        Condition = { StringLike = { "ses:FromAddress" = "*${var.email_from}*" } }
      }] : [],
      try(each.value.deletes_logins, false) ? [{
        Effect   = "Allow"
        Action   = "cognito-idp:AdminDeleteUser"
        Resource = aws_cognito_user_pool.user_pool.arn
      }] : [],
    )
  })
}
