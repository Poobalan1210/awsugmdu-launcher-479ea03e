# "Sync from Meetup": creates draft meetups for events on the group's public
# Meetup calendar feed that are not yet on the platform
# (lambda/meetups-crud/meetup-sync.js). Runs once a day, and from the admin
# console through POST /meetups/sync-meetup. A static path segment takes
# precedence over the sibling /meetups/{id}, so no meetup id can collide with it.

# Once a day: 20:30 UTC, which is 02:00 IST.
resource "aws_cloudwatch_event_rule" "meetup_sync" {
  name                = "${var.project_name}-meetup-sync"
  description         = "Daily read of the public Meetup calendar feed; new events become draft meetups"
  schedule_expression = "cron(30 20 * * ? *)"

  tags = {
    Name = "${var.project_name}-meetup-sync"
  }
}

resource "aws_cloudwatch_event_target" "meetup_sync" {
  rule      = aws_cloudwatch_event_rule.meetup_sync.name
  target_id = "meetup-sync"
  arn       = aws_lambda_alias.live["meetups-crud"].arn

  input = jsonencode({
    task = "meetup-sync"
  })
}

resource "aws_lambda_permission" "events_meetup_sync" {
  statement_id  = "AllowEventBridgeInvokeMeetupSync"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.meetups_crud.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.meetup_sync.arn
}

resource "aws_api_gateway_resource" "meetups_sync_meetup" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.meetups.id
  path_part   = "sync-meetup"
}

resource "aws_api_gateway_method" "meetups_sync_meetup_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups_sync_meetup.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "meetups_sync_meetup_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.meetups_sync_meetup.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_integration" "meetups_sync_meetup_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_sync_meetup.id
  http_method = aws_api_gateway_method.meetups_sync_meetup_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["meetups-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "meetups_sync_meetup_options_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_sync_meetup.id
  http_method = aws_api_gateway_method.meetups_sync_meetup_options.http_method

  type = "MOCK"

  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_method_response" "meetups_sync_meetup_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_sync_meetup.id
  http_method = aws_api_gateway_method.meetups_sync_meetup_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
    "method.response.header.Access-Control-Max-Age"       = true
  }
}

resource "aws_api_gateway_integration_response" "meetups_sync_meetup_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.meetups_sync_meetup.id
  http_method = aws_api_gateway_method.meetups_sync_meetup_options.http_method
  status_code = aws_api_gateway_method_response.meetups_sync_meetup_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token'"
    "method.response.header.Access-Control-Allow-Methods" = "'POST,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }

  depends_on = [aws_api_gateway_integration.meetups_sync_meetup_options_lambda]
}
