# ==========================================
# Tables for data that used to be lists inside other items, and how far each
# move has got. lambda/shared/stages.js says what each setting does.
#
# For each move, in order (scripts/data-moves.cjs does the copying):
#   1. deploy with the defaults, which write to both places
#   2. node scripts/data-moves.cjs backfill <move> --apply
#   3. node scripts/data-moves.cjs check <move>, until it finds no differences
#   4. change the setting below and deploy
#
# points_stage and registrations_stage: dual, read-new, new. dual and read-new
# can be swapped freely. Once new, the old lists stop being updated.
#
# posts_stage (circle messages, sprint submissions, forum posts): old, paused,
# new. While paused, members can read but not post, so nothing is missed by
# the copy. Set it, copy, check, then set new.
#
# user_indexes_ready: true once `backfill profiles` has run.
# ==========================================
variable "points_stage" {
  description = "How far points have moved to the ledger table"
  type        = string
  default     = "dual"
  validation {
    condition     = contains(["dual", "read-new", "new"], var.points_stage)
    error_message = "points_stage must be dual, read-new or new."
  }
}

variable "registrations_stage" {
  description = "How far registrations have moved to their own table"
  type        = string
  default     = "dual"
  validation {
    condition     = contains(["dual", "read-new", "new"], var.registrations_stage)
    error_message = "registrations_stage must be dual, read-new or new."
  }
}

variable "posts_stage" {
  description = "How far circle messages, sprint submissions and forum posts have moved to their own tables"
  type        = string
  default     = "old"
  validation {
    condition     = contains(["old", "paused", "new"], var.posts_stage)
    error_message = "posts_stage must be old, paused or new."
  }
}

variable "user_indexes_ready" {
  description = "Whether every member has the fields the leaderboard and profile link indexes need"
  type        = bool
  default     = false
}

locals {
  data_move_env = {
    POINTS_STAGE        = var.points_stage
    REGISTRATIONS_STAGE = var.registrations_stage
    POSTS_STAGE         = var.posts_stage
    USER_INDEXES_READY  = tostring(var.user_indexes_ready)
  }
}

# Every change to a member's points, once each.
resource "aws_dynamodb_table" "points_ledger" {
  name         = "${var.project_name}-points-ledger"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "userId"
  range_key    = "entryKey" # what earned it, such as meetup#<id>, so it counts once

  attribute {
    name = "userId"
    type = "S"
  }

  attribute {
    name = "entryKey"
    type = "S"
  }

  attribute {
    name = "feed"
    type = "S"
  }

  attribute {
    name = "createdAt"
    type = "S"
  }

  # The newest awards across all members, for the admin page.
  global_secondary_index {
    name            = "recent-index"
    hash_key        = "feed"
    range_key       = "createdAt"
    projection_type = "ALL"
  }

  point_in_time_recovery {
    enabled = true
  }

  deletion_protection_enabled = true

  lifecycle {
    prevent_destroy = true
  }
}

# Who is in which meetup, sprint, sprint session or circle.
resource "aws_dynamodb_table" "registrations" {
  name         = "${var.project_name}-registrations"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "eventKey"
  range_key    = "userId"

  attribute {
    name = "eventKey"
    type = "S"
  }

  attribute {
    name = "userId"
    type = "S"
  }

  attribute {
    name = "registeredAt"
    type = "S"
  }

  global_secondary_index {
    name            = "user-index"
    hash_key        = "userId"
    range_key       = "registeredAt"
    projection_type = "ALL"
  }

  point_in_time_recovery {
    enabled = true
  }

  deletion_protection_enabled = true

  lifecycle {
    prevent_destroy = true
  }
}

# Circle messages and sprint forum posts, with their replies.
resource "aws_dynamodb_table" "community_posts" {
  name         = "${var.project_name}-community-posts"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "threadKey"
  range_key    = "postKey"

  attribute {
    name = "threadKey"
    type = "S"
  }

  attribute {
    name = "postKey"
    type = "S"
  }

  attribute {
    name = "userId"
    type = "S"
  }

  attribute {
    name = "createdAt"
    type = "S"
  }

  attribute {
    name = "pinnedIn"
    type = "S"
  }

  global_secondary_index {
    name            = "author-index"
    hash_key        = "userId"
    range_key       = "createdAt"
    projection_type = "ALL"
  }

  global_secondary_index {
    name            = "pinned-index"
    hash_key        = "pinnedIn"
    range_key       = "postKey"
    projection_type = "ALL"
  }

  point_in_time_recovery {
    enabled = true
  }

  deletion_protection_enabled = true

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_dynamodb_table" "sprint_submissions" {
  name         = "${var.project_name}-sprint-submissions"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "sprintId"
  range_key    = "id"

  attribute {
    name = "sprintId"
    type = "S"
  }

  attribute {
    name = "id"
    type = "S"
  }

  attribute {
    name = "userId"
    type = "S"
  }

  attribute {
    name = "submittedAt"
    type = "S"
  }

  global_secondary_index {
    name            = "user-index"
    hash_key        = "userId"
    range_key       = "submittedAt"
    projection_type = "ALL"
  }

  point_in_time_recovery {
    enabled = true
  }

  deletion_protection_enabled = true

  lifecycle {
    prevent_destroy = true
  }
}

# Account deletions: who asked, when, and any step that still has to be retried.
resource "aws_dynamodb_table" "account_deletions" {
  name         = "${var.project_name}-account-deletions"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "userId"

  attribute {
    name = "userId"
    type = "S"
  }

  point_in_time_recovery {
    enabled = true
  }

  deletion_protection_enabled = true

  lifecycle {
    prevent_destroy = true
  }
}
