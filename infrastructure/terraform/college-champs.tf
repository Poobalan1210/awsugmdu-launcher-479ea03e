# DynamoDB Table for College Champs
resource "aws_dynamodb_table" "colleges" {
  name         = "${var.project_name}-colleges"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }

  attribute {
    name = "rank"
    type = "N"
  }

  attribute {
    name = "champsLeadId"
    type = "S"
  }

  global_secondary_index {
    name            = "rank-index"
    hash_key        = "rank"
    projection_type = "ALL"
  }

  global_secondary_index {
    name            = "champsLeadId-index"
    hash_key        = "champsLeadId"
    projection_type = "ALL"
  }

  # Note: This is a sparse index - only items with champsLeadId will be indexed

  point_in_time_recovery {
    enabled = true
  }

  deletion_protection_enabled = true

  lifecycle {
    prevent_destroy = true
  }

  tags = {
    Name = "${var.project_name}-colleges-table"
  }
}

# Archive Lambda function for colleges CRUD
data "archive_file" "colleges_crud" {
  type        = "zip"
  source_dir  = "${path.module}/lambda/colleges-crud"
  output_path = "${path.module}/lambda/colleges-crud.zip"
  excludes    = ["node_modules", "*.zip"]
}

# Lambda: Colleges CRUD
resource "aws_lambda_function" "colleges_crud" {
  filename         = data.archive_file.colleges_crud.output_path
  function_name    = "${var.project_name}-colleges-crud"
  role             = aws_iam_role.lambda["colleges-crud"].arn
  handler          = "index.handler"
  source_code_hash = data.archive_file.colleges_crud.output_base64sha256
  runtime          = local.node_runtime
  memory_size      = local.api_memory
  publish          = true
  timeout          = 30

  environment {
    variables = merge(local.lambda_env["colleges-crud"], {
      SES_FROM_EMAIL = var.email_from
      APP_URL        = var.app_url
    })
  }

  tags = {
    Name = "${var.project_name}-colleges-crud"
  }

  depends_on = [aws_iam_role_policy.lambda]
}

# API Gateway Resources for Colleges
resource "aws_api_gateway_resource" "colleges" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_rest_api.api.root_resource_id
  path_part   = "colleges"
}

resource "aws_api_gateway_resource" "colleges_id" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.colleges.id
  path_part   = "{id}"
}

resource "aws_api_gateway_resource" "colleges_id_tasks" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.colleges_id.id
  path_part   = "tasks"
}

resource "aws_api_gateway_resource" "colleges_id_tasks_taskid" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.colleges_id_tasks.id
  path_part   = "{taskId}"
}

resource "aws_api_gateway_resource" "colleges_id_events" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.colleges_id.id
  path_part   = "events"
}

resource "aws_api_gateway_resource" "colleges_id_members" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.colleges_id.id
  path_part   = "members"
}

# API Gateway Methods for Colleges
resource "aws_api_gateway_method" "colleges_get" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges.id
  http_method   = "GET"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_id_get" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_id.id
  http_method   = "GET"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_id_put" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_id.id
  http_method   = "PUT"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_id_delete" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_id.id
  http_method   = "DELETE"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_id_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_id.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_id_tasks_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_id_tasks.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_id_tasks_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_id_tasks.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_id_tasks_taskid_put" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_id_tasks_taskid.id
  http_method   = "PUT"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_id_tasks_taskid_delete" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_id_tasks_taskid.id
  http_method   = "DELETE"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_id_tasks_taskid_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_id_tasks_taskid.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_id_events_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_id_events.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_id_events_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_id_events.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_id_members_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_id_members.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_id_members_delete" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_id_members.id
  http_method   = "DELETE"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_id_members_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_id_members.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

# API Gateway Integrations for Colleges
resource "aws_api_gateway_integration" "colleges_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges.id
  http_method = aws_api_gateway_method.colleges_get.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["colleges-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "colleges_post_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges.id
  http_method = aws_api_gateway_method.colleges_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["colleges-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "colleges_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges.id
  http_method = aws_api_gateway_method.colleges_options.http_method

  type = "MOCK"
  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_integration" "colleges_id_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id.id
  http_method = aws_api_gateway_method.colleges_id_get.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["colleges-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "colleges_id_put_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id.id
  http_method = aws_api_gateway_method.colleges_id_put.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["colleges-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "colleges_id_delete_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id.id
  http_method = aws_api_gateway_method.colleges_id_delete.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["colleges-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "colleges_id_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id.id
  http_method = aws_api_gateway_method.colleges_id_options.http_method

  type = "MOCK"
  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_integration" "colleges_id_tasks_post_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_tasks.id
  http_method = aws_api_gateway_method.colleges_id_tasks_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["colleges-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "colleges_id_tasks_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_tasks.id
  http_method = aws_api_gateway_method.colleges_id_tasks_options.http_method

  type = "MOCK"
  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_integration" "colleges_id_tasks_taskid_put_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_tasks_taskid.id
  http_method = aws_api_gateway_method.colleges_id_tasks_taskid_put.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["colleges-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "colleges_id_tasks_taskid_delete_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_tasks_taskid.id
  http_method = aws_api_gateway_method.colleges_id_tasks_taskid_delete.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["colleges-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "colleges_id_tasks_taskid_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_tasks_taskid.id
  http_method = aws_api_gateway_method.colleges_id_tasks_taskid_options.http_method

  type = "MOCK"
  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_integration" "colleges_id_events_post_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_events.id
  http_method = aws_api_gateway_method.colleges_id_events_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["colleges-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "colleges_id_events_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_events.id
  http_method = aws_api_gateway_method.colleges_id_events_options.http_method

  type = "MOCK"
  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_integration" "colleges_id_members_post_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_members.id
  http_method = aws_api_gateway_method.colleges_id_members_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["colleges-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "colleges_id_members_delete_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_members.id
  http_method = aws_api_gateway_method.colleges_id_members_delete.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["colleges-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "colleges_id_members_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_members.id
  http_method = aws_api_gateway_method.colleges_id_members_options.http_method

  type = "MOCK"
  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

# Method Responses for CORS
resource "aws_api_gateway_method_response" "colleges_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges.id
  http_method = aws_api_gateway_method.colleges_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
    "method.response.header.Access-Control-Max-Age"       = true
  }
}

resource "aws_api_gateway_integration_response" "colleges_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges.id
  http_method = aws_api_gateway_method.colleges_options.http_method
  status_code = aws_api_gateway_method_response.colleges_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,Authorization'"
    "method.response.header.Access-Control-Allow-Methods" = "'GET,POST,PUT,DELETE,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}

resource "aws_api_gateway_method_response" "colleges_id_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id.id
  http_method = aws_api_gateway_method.colleges_id_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
    "method.response.header.Access-Control-Max-Age"       = true
  }
}

resource "aws_api_gateway_integration_response" "colleges_id_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id.id
  http_method = aws_api_gateway_method.colleges_id_options.http_method
  status_code = aws_api_gateway_method_response.colleges_id_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,Authorization'"
    "method.response.header.Access-Control-Allow-Methods" = "'GET,POST,PUT,DELETE,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}

resource "aws_api_gateway_method_response" "colleges_id_tasks_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_tasks.id
  http_method = aws_api_gateway_method.colleges_id_tasks_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
    "method.response.header.Access-Control-Max-Age"       = true
  }
}

resource "aws_api_gateway_integration_response" "colleges_id_tasks_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_tasks.id
  http_method = aws_api_gateway_method.colleges_id_tasks_options.http_method
  status_code = aws_api_gateway_method_response.colleges_id_tasks_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,Authorization'"
    "method.response.header.Access-Control-Allow-Methods" = "'POST,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}

resource "aws_api_gateway_method_response" "colleges_id_tasks_taskid_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_tasks_taskid.id
  http_method = aws_api_gateway_method.colleges_id_tasks_taskid_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
    "method.response.header.Access-Control-Max-Age"       = true
  }
}

resource "aws_api_gateway_integration_response" "colleges_id_tasks_taskid_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_tasks_taskid.id
  http_method = aws_api_gateway_method.colleges_id_tasks_taskid_options.http_method
  status_code = aws_api_gateway_method_response.colleges_id_tasks_taskid_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,Authorization'"
    "method.response.header.Access-Control-Allow-Methods" = "'PUT,DELETE,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}

resource "aws_api_gateway_method_response" "colleges_id_events_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_events.id
  http_method = aws_api_gateway_method.colleges_id_events_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
    "method.response.header.Access-Control-Max-Age"       = true
  }
}

resource "aws_api_gateway_integration_response" "colleges_id_events_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_events.id
  http_method = aws_api_gateway_method.colleges_id_events_options.http_method
  status_code = aws_api_gateway_method_response.colleges_id_events_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,Authorization'"
    "method.response.header.Access-Control-Allow-Methods" = "'POST,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}

resource "aws_api_gateway_method_response" "colleges_id_members_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_members.id
  http_method = aws_api_gateway_method.colleges_id_members_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
    "method.response.header.Access-Control-Max-Age"       = true
  }
}

resource "aws_api_gateway_integration_response" "colleges_id_members_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_members.id
  http_method = aws_api_gateway_method.colleges_id_members_options.http_method
  status_code = aws_api_gateway_method_response.colleges_id_members_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,Authorization'"
    "method.response.header.Access-Control-Allow-Methods" = "'POST,DELETE,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}

# Lambda Permissions
resource "aws_lambda_permission" "colleges_api_gateway" {
  statement_id  = "AllowAPIGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.colleges_crud.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_api_gateway_rest_api.api.execution_arn}/*/*"
}

# Outputs
output "colleges_table_name" {
  description = "Name of the Colleges DynamoDB table"
  value       = aws_dynamodb_table.colleges.name
}

output "colleges_lambda_function_name" {
  description = "Name of the Colleges CRUD Lambda function"
  value       = aws_lambda_function.colleges_crud.function_name
}

# API Gateway Resource for assign-tasks
resource "aws_api_gateway_resource" "colleges_id_assign_tasks" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.colleges_id.id
  path_part   = "assign-tasks"
}

# API Gateway Methods for assign-tasks
resource "aws_api_gateway_method" "colleges_id_assign_tasks_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_id_assign_tasks.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_id_assign_tasks_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_id_assign_tasks.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

# API Gateway Integrations for assign-tasks
resource "aws_api_gateway_integration" "colleges_id_assign_tasks_post_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_assign_tasks.id
  http_method = aws_api_gateway_method.colleges_id_assign_tasks_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["colleges-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "colleges_id_assign_tasks_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_assign_tasks.id
  http_method = aws_api_gateway_method.colleges_id_assign_tasks_options.http_method

  type = "MOCK"
  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

# Method Responses for CORS
resource "aws_api_gateway_method_response" "colleges_id_assign_tasks_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_assign_tasks.id
  http_method = aws_api_gateway_method.colleges_id_assign_tasks_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
    "method.response.header.Access-Control-Max-Age"       = true
  }
}

resource "aws_api_gateway_integration_response" "colleges_id_assign_tasks_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_assign_tasks.id
  http_method = aws_api_gateway_method.colleges_id_assign_tasks_options.http_method
  status_code = aws_api_gateway_method_response.colleges_id_assign_tasks_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,Authorization'"
    "method.response.header.Access-Control-Allow-Methods" = "'POST,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}

# ==================== TASK SUBMISSIONS ====================

# /colleges/{id}/tasks/{taskId}/submit
resource "aws_api_gateway_resource" "colleges_id_tasks_taskid_submit" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.colleges_id_tasks_taskid.id
  path_part   = "submit"
}

resource "aws_api_gateway_method" "colleges_id_tasks_taskid_submit_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_id_tasks_taskid_submit.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_id_tasks_taskid_submit_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_id_tasks_taskid_submit.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_integration" "colleges_id_tasks_taskid_submit_post_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_tasks_taskid_submit.id
  http_method = aws_api_gateway_method.colleges_id_tasks_taskid_submit_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["colleges-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "colleges_id_tasks_taskid_submit_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_tasks_taskid_submit.id
  http_method = aws_api_gateway_method.colleges_id_tasks_taskid_submit_options.http_method

  type = "MOCK"
  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_method_response" "colleges_id_tasks_taskid_submit_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_tasks_taskid_submit.id
  http_method = aws_api_gateway_method.colleges_id_tasks_taskid_submit_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
    "method.response.header.Access-Control-Max-Age"       = true
  }
}

resource "aws_api_gateway_integration_response" "colleges_id_tasks_taskid_submit_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_id_tasks_taskid_submit.id
  http_method = aws_api_gateway_method.colleges_id_tasks_taskid_submit_options.http_method
  status_code = aws_api_gateway_method_response.colleges_id_tasks_taskid_submit_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,Authorization'"
    "method.response.header.Access-Control-Allow-Methods" = "'POST,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}

# /colleges/submissions (GET all submissions)
resource "aws_api_gateway_resource" "colleges_submissions" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.colleges.id
  path_part   = "submissions"
}

resource "aws_api_gateway_method" "colleges_submissions_get" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_submissions.id
  http_method   = "GET"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_submissions_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_submissions.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_integration" "colleges_submissions_get_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_submissions.id
  http_method = aws_api_gateway_method.colleges_submissions_get.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["colleges-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "colleges_submissions_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_submissions.id
  http_method = aws_api_gateway_method.colleges_submissions_options.http_method

  type = "MOCK"
  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_method_response" "colleges_submissions_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_submissions.id
  http_method = aws_api_gateway_method.colleges_submissions_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
    "method.response.header.Access-Control-Max-Age"       = true
  }
}

resource "aws_api_gateway_integration_response" "colleges_submissions_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_submissions.id
  http_method = aws_api_gateway_method.colleges_submissions_options.http_method
  status_code = aws_api_gateway_method_response.colleges_submissions_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,Authorization'"
    "method.response.header.Access-Control-Allow-Methods" = "'GET,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}

# /colleges/submissions/{submissionId}/review
resource "aws_api_gateway_resource" "colleges_submissions_id" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.colleges_submissions.id
  path_part   = "{submissionId}"
}

resource "aws_api_gateway_resource" "colleges_submissions_id_review" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.colleges_submissions_id.id
  path_part   = "review"
}

resource "aws_api_gateway_method" "colleges_submissions_id_review_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_submissions_id_review.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_submissions_id_review_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_submissions_id_review.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_integration" "colleges_submissions_id_review_post_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_submissions_id_review.id
  http_method = aws_api_gateway_method.colleges_submissions_id_review_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["colleges-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "colleges_submissions_id_review_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_submissions_id_review.id
  http_method = aws_api_gateway_method.colleges_submissions_id_review_options.http_method

  type = "MOCK"
  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_method_response" "colleges_submissions_id_review_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_submissions_id_review.id
  http_method = aws_api_gateway_method.colleges_submissions_id_review_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
    "method.response.header.Access-Control-Max-Age"       = true
  }
}

resource "aws_api_gateway_integration_response" "colleges_submissions_id_review_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_submissions_id_review.id
  http_method = aws_api_gateway_method.colleges_submissions_id_review_options.http_method
  status_code = aws_api_gateway_method_response.colleges_submissions_id_review_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,Authorization'"
    "method.response.header.Access-Control-Allow-Methods" = "'POST,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}


# ==================== GLOBAL TASKS MANAGEMENT ====================

# /colleges/tasks (global tasks)
resource "aws_api_gateway_resource" "colleges_tasks" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.colleges.id
  path_part   = "tasks"
}

resource "aws_api_gateway_method" "colleges_tasks_get" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_tasks.id
  http_method   = "GET"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_tasks_post" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_tasks.id
  http_method   = "POST"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_tasks_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_tasks.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_integration" "colleges_tasks_get_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_tasks.id
  http_method = aws_api_gateway_method.colleges_tasks_get.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["colleges-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "colleges_tasks_post_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_tasks.id
  http_method = aws_api_gateway_method.colleges_tasks_post.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["colleges-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "colleges_tasks_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_tasks.id
  http_method = aws_api_gateway_method.colleges_tasks_options.http_method

  type = "MOCK"
  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_method_response" "colleges_tasks_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_tasks.id
  http_method = aws_api_gateway_method.colleges_tasks_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
    "method.response.header.Access-Control-Max-Age"       = true
  }
}

resource "aws_api_gateway_integration_response" "colleges_tasks_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_tasks.id
  http_method = aws_api_gateway_method.colleges_tasks_options.http_method
  status_code = aws_api_gateway_method_response.colleges_tasks_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,Authorization'"
    "method.response.header.Access-Control-Allow-Methods" = "'GET,POST,PUT,DELETE,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}

# /colleges/tasks/{taskId}
resource "aws_api_gateway_resource" "colleges_tasks_id" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  parent_id   = aws_api_gateway_resource.colleges_tasks.id
  path_part   = "{taskId}"
}

resource "aws_api_gateway_method" "colleges_tasks_id_put" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_tasks_id.id
  http_method   = "PUT"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_tasks_id_delete" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_tasks_id.id
  http_method   = "DELETE"
  authorization = "NONE"
}

resource "aws_api_gateway_method" "colleges_tasks_id_options" {
  rest_api_id   = aws_api_gateway_rest_api.api.id
  resource_id   = aws_api_gateway_resource.colleges_tasks_id.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_integration" "colleges_tasks_id_put_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_tasks_id.id
  http_method = aws_api_gateway_method.colleges_tasks_id_put.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["colleges-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "colleges_tasks_id_delete_lambda" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_tasks_id.id
  http_method = aws_api_gateway_method.colleges_tasks_id_delete.http_method

  integration_http_method = "POST"
  type                    = "AWS_PROXY"
  uri                     = aws_lambda_alias.live["colleges-crud"].invoke_arn
}

resource "aws_api_gateway_integration" "colleges_tasks_id_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_tasks_id.id
  http_method = aws_api_gateway_method.colleges_tasks_id_options.http_method

  type = "MOCK"
  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_method_response" "colleges_tasks_id_options_200" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_tasks_id.id
  http_method = aws_api_gateway_method.colleges_tasks_id_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
    "method.response.header.Access-Control-Max-Age"       = true
  }
}

resource "aws_api_gateway_integration_response" "colleges_tasks_id_options" {
  rest_api_id = aws_api_gateway_rest_api.api.id
  resource_id = aws_api_gateway_resource.colleges_tasks_id.id
  http_method = aws_api_gateway_method.colleges_tasks_id_options.http_method
  status_code = aws_api_gateway_method_response.colleges_tasks_id_options_200.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,Authorization'"
    "method.response.header.Access-Control-Allow-Methods" = "'PUT,DELETE,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
    "method.response.header.Access-Control-Max-Age"       = "'7200'"
  }
}
