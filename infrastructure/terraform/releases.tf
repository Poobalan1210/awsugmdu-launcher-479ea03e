# ==========================================
# Releases
#
# Each deploy publishes a numbered version of every function that changed. API
# routes, schedules and the meetup stream call the "live" alias, so putting the
# last version back is one alias change: see rollback.sh.
#
# A rollback lasts until the next deploy, which moves every alias to the newest
# version again. Fix or revert the code before deploying.
# ==========================================
locals {
  functions = {
    "achievements-crud"   = aws_lambda_function.achievements_crud
    "aws-events-crud"     = aws_lambda_function.aws_events_crud
    "badges-crud"         = aws_lambda_function.badges_crud
    "builder-center-crud" = aws_lambda_function.builder_center_crud
    "builder-center-sync" = aws_lambda_function.builder_center_sync
    "campaign-crud"       = aws_lambda_function.campaign_crud
    "circle-digest"       = aws_lambda_function.circle_digest
    "circles-crud"        = aws_lambda_function.certifications_crud
    "cloud-clubs-crud"    = aws_lambda_function.cloud_clubs_crud
    "colleges-crud"       = aws_lambda_function.colleges_crud
    "discussions-crud"    = aws_lambda_function.discussions_crud
    "hackathons-crud"     = aws_lambda_function.hackathons_crud
    "kironomics-crud"     = aws_lambda_function.kironomics_crud
    "meetup-reminder"     = aws_lambda_function.meetup_reminder
    "meetup-verification" = aws_lambda_function.meetup_verification
    "meetups-crud"        = aws_lambda_function.meetups_crud
    "points-crud"         = aws_lambda_function.points_crud
    "s3-upload"           = aws_lambda_function.s3_upload
    "social-agent"        = aws_lambda_function.social_agent
    "social-crud"         = aws_lambda_function.social_crud
    "spotlight-crud"      = aws_lambda_function.spotlight_crud
    "sprints-crud"        = aws_lambda_function.sprints_crud
    "stats-crud"          = aws_lambda_function.stats_crud
    "store-crud"          = aws_lambda_function.store_crud
    "user-roles-crud"     = aws_lambda_function.user_roles_crud
    "users-crud"          = aws_lambda_function.users_crud
  }

  not_in_api = ["builder-center-sync", "circle-digest", "meetup-reminder", "social-agent"]

  # EventBridge rules. The two EventBridge Scheduler schedules use a role instead.
  event_rules = {
    "builder-center-sync" = { function = "builder-center-sync", arn = aws_cloudwatch_event_rule.builder_center_sync.arn }
    "campaign-sweep"      = { function = "campaign-crud", arn = aws_cloudwatch_event_rule.campaign_sweep.arn }
    "campaign-reminders"  = { function = "campaign-crud", arn = aws_cloudwatch_event_rule.campaign_reminders.arn }
    "meetup-sync"         = { function = "meetups-crud", arn = aws_cloudwatch_event_rule.meetup_sync.arn }
  }
}

resource "aws_lambda_alias" "live" {
  for_each         = local.functions
  name             = "live"
  description      = "What the site uses"
  function_name    = each.value.function_name
  function_version = each.value.version
}

# The permissions without a qualifier, next to each API, stay for now: the API
# release before this one calls the functions directly.
resource "aws_lambda_permission" "api_live" {
  for_each      = { for name, _ in local.functions : name => name if !contains(local.not_in_api, name) }
  statement_id  = "AllowApiGatewayLive"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_alias.live[each.key].function_name
  qualifier     = aws_lambda_alias.live[each.key].name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_api_gateway_rest_api.api.execution_arn}/*/*"
}

resource "aws_lambda_permission" "events_live" {
  for_each      = local.event_rules
  statement_id  = "AllowEventBridgeLive-${each.key}"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_alias.live[each.value.function].function_name
  qualifier     = aws_lambda_alias.live[each.value.function].name
  principal     = "events.amazonaws.com"
  source_arn    = each.value.arn
}

# API Gateway's own errors (throttled, timed out, no such route) have no CORS
# headers by default, so the site would report them as a network failure.
resource "aws_api_gateway_gateway_response" "errors" {
  for_each      = toset(["DEFAULT_4XX", "DEFAULT_5XX"])
  rest_api_id   = aws_api_gateway_rest_api.api.id
  response_type = each.key

  response_parameters = {
    "gatewayresponse.header.Access-Control-Allow-Origin"  = "'*'"
    "gatewayresponse.header.Access-Control-Allow-Headers" = "'Content-Type,Authorization'"
  }

  response_templates = {
    "application/json" = "{\"error\":$context.error.messageString}"
  }
}
