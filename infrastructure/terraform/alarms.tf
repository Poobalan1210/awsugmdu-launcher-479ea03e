# ==========================================
# Alarms, emailed to var.alarm_email. AWS sends that address a confirmation
# link first; nothing arrives until it is clicked.
# ==========================================
variable "alarm_email" {
  description = "Where to send alarms. Empty creates the alarms without emailing anyone."
  type        = string
  default     = ""
}

resource "aws_sns_topic" "alarms" {
  name = "${var.project_name}-alarms"
}

resource "aws_sns_topic_subscription" "alarm_email" {
  count     = var.alarm_email == "" ? 0 : 1
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

locals {
  alarms = merge(
    {
      "api-errors" = {
        about      = "The API returned 5 or more server errors in 5 minutes"
        namespace  = "AWS/ApiGateway", metric = "5XXError", threshold = 5, period = 300
        dimensions = { ApiName = aws_api_gateway_rest_api.api.name, Stage = var.environment }
      }
      "lambda-errors" = {
        about     = "Lambda functions failed 3 or more times in 5 minutes"
        namespace = "AWS/Lambda", metric = "Errors", threshold = 3, period = 300, dimensions = {}
      }
      "lambda-throttles" = {
        about     = "Lambda turned requests away because too many ran at once"
        namespace = "AWS/Lambda", metric = "Throttles", threshold = 1, period = 300, dimensions = {}
      }
      "schedule-errors" = {
        about     = "A scheduled job (circle digest or Meetup reminder) could not be started"
        namespace = "AWS/Scheduler", metric = "TargetErrorCount", threshold = 1, period = 3600, dimensions = { ScheduleGroup = "default" }
      }
    },
    # These run on their own, so nobody would see them fail.
    { for name in local.not_in_api : "${name}-errors" => {
      about      = "${name} failed"
      namespace  = "AWS/Lambda", metric = "Errors", threshold = 1, period = 3600
      dimensions = { FunctionName = local.functions[name].function_name }
    } },
    { for name, rule in local.event_rules : "${name}-not-started" => {
      about      = "The ${name} schedule could not start its function"
      namespace  = "AWS/Events", metric = "FailedInvocations", threshold = 1, period = 3600
      dimensions = { RuleName = split("/", rule.arn)[1] }
    } },
  )
}

resource "aws_cloudwatch_metric_alarm" "alarm" {
  for_each            = local.alarms
  alarm_name          = "${var.project_name}-${each.key}"
  alarm_description   = each.value.about
  namespace           = each.value.namespace
  metric_name         = each.value.metric
  dimensions          = each.value.dimensions
  statistic           = "Sum"
  period              = each.value.period
  evaluation_periods  = 1
  threshold           = each.value.threshold
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
  ok_actions          = [aws_sns_topic.alarms.arn]
}
