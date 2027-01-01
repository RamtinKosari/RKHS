import type { NotificationSound } from "./notification-sound"
export type Trigger = "storage.file.uploaded" | "planner.session.stopped" | "planner.item.completed" |
  "finance.transaction.created" | "creative.document.saved" | "news.article.matched" | "schedule.daily" | "schedule.weekly" | "schedule.monthly"
export type ActionType = "bookshelf.import_pdf" | "storage.copy" | "report.weekly" | "activity.log" |
  "planner.create_task" | "notification.inbox" | "creative.snapshot" | "finance.budget_alert" | "news.digest"
export type Action = { type: ActionType; folder?: string; title?: string; days?: number; message?: string; sound?: NotificationSound | "topic" }
export type Workflow = {
  id: string; name: string; trigger: Trigger; extension: string; weekday: number; monthday?: number; time: string
  timezone: string; actions: Action[]; enabled: boolean; kind_filter?: string; min_cents?: number
}
export type Run = { id: string; workflow_id: string; name: string; event_id: string; state: string; error: string; created: number; results: string[] }
export type Notice = { id: string; message: string; created: number; read: boolean; sound?: NotificationSound; topic?: string; url?: string; source?: string; target?: string }
export const triggerLabels: Record<Trigger, string> = {
  "storage.file.uploaded": "File uploaded to Storage", "planner.session.stopped": "Planner timer stopped",
  "planner.item.completed": "Planner item completed", "finance.transaction.created": "Finance transaction added",
  "creative.document.saved": "Creative document saved", "news.article.matched": "News matches a topic", "schedule.daily": "Daily schedule",
  "schedule.weekly": "Weekly schedule", "schedule.monthly": "Monthly schedule",
}
export const actionLabels: Record<ActionType, string> = {
  "bookshelf.import_pdf": "Copy PDF to Bookshelf Inbox", "storage.copy": "Copy uploaded file to folder",
  "report.weekly": "Create weekly activity report", "activity.log": "Record event in run history",
  "planner.create_task": "Create a Planner task", "notification.inbox": "Send an inbox notification",
  "news.digest": "Create weekly news digest", "creative.snapshot": "Export a creative snapshot", "finance.budget_alert": "Check the monthly budget",
}
export const filters: Partial<Record<Trigger, string[]>> = {
  "planner.session.stopped": ["task", "study", "other"], "planner.item.completed": ["task", "event", "study"],
  "finance.transaction.created": ["income", "expense"], "creative.document.saved": ["drawing", "diagram", "moodboard", "storyboard"],
}

export const automationInboxEvent = "rkhs-open-automation-inbox"
