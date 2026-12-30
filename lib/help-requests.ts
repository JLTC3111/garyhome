export type HelpStatus = "new" | "in_progress" | "done";
/** Someone who asked for help on Connect ("help"), or left feedback there and wants a reply ("reply"). */
export type HelpRequest = {
  id: string; reference: string; kind: "help" | "reply"; name: string; email: string; phone: string; message: string;
  services: string[]; representative: string; rating: number | null; status: HelpStatus; staff_note: string;
  updated_by_name: string; created_at: string; updated_at: string;
};
export const HELP_STATUS: Record<HelpStatus, readonly [string, string]> = {
  new: ["New", "Mới"], in_progress: ["In progress", "Đang xử lý"], done: ["Done", "Đã xong"],
};
export const HELP_KIND: Record<HelpRequest["kind"], readonly [string, string]> = {
  help: ["Asked for help", "Cần hỗ trợ"], reply: ["Left feedback and wants a reply", "Đã gửi phản hồi và muốn được trả lời"],
};
/** The services a customer can choose on Connect. */
export const CONNECT_SERVICES: Record<string, readonly [string, string]> = {
  home: ["Housing", "Nhà ở"], job: ["Jobs", "Việc làm"], paperwork: ["Paperwork", "Giấy tờ"],
};
