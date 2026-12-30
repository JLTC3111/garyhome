import type { StaffPhoto } from "./staff";

export type StudioCategory="team"|"profile"|"enquiry"|"feedback"|"commission"|"landlord"|"help";
export type StudioNotification={id:string;category:StudioCategory;action:string;actor_name:string;actor_user_id:string|null;actor_avatar_path?:string;actor_avatar_bucket?:StaffPhoto["avatar_bucket"];target_name:string;target_user_id:string|null;target_role:string|null;details:Record<string,unknown>;created_at:string;unread:boolean};
export const notificationActions:Record<string,readonly[string,string]>={
 "enquiry.chat_started":["New live chat started","Có cuộc trò chuyện trực tiếp mới"],
 "enquiry.reply_received":["New customer reply","Phản hồi mới từ khách"],
 "enquiry.updated":["Enquiry updated","Yêu cầu đã được cập nhật"],
 "enquiry.team_replied":["Team replied to enquiry","Đội ngũ đã phản hồi yêu cầu"],
 "team.invitation_revoked":["Invitation revoked","Đã thu hồi lời mời"],
 "team.invitation_role_changed":["Intended role updated","Đã cập nhật vai trò dự kiến"],
 "team.invitation_renewed":["Invitation renewed","Đã gia hạn lời mời"],
 "help.received":["New help request","Yêu cầu hỗ trợ mới"],"help.status_changed":["Help request updated","Đã cập nhật yêu cầu hỗ trợ"],
 "landlord.received":["New property introduction","Giới thiệu bất động sản mới"],"landlord.reviewed":["Property introduction reviewed","Đã xem xét bất động sản"],"landlord.assigned":["Property introduction assigned","Đã phân công phụ trách bất động sản"],"landlord.draft_created":["Rental draft created from an introduction","Đã tạo tin đăng nháp từ giới thiệu"],"landlord.deleted":["Property introduction deleted","Đã xóa thông tin giới thiệu bất động sản"],
 "password.temporary_requested":["Temporary staff password reset requested","Đã yêu cầu đặt mật khẩu tạm thời"],"password.temporary_failed":["Temporary password reset could not be confirmed","Chưa xác nhận được mật khẩu tạm thời"],
 "team.created":["Team member created","Đã tạo thành viên"],"team.assigned":["Staff access assigned","Đã cấp quyền nhân viên"],"team.role_changed":["Role changed","Đã đổi vai trò"],"team.disabled":["Staff access disabled","Đã tắt quyền nhân viên"],"team.restored":["Staff access restored","Đã khôi phục quyền nhân viên"],"team.deleted":["Staff access deleted","Đã xóa quyền nhân viên"],"team.details_changed":["Staff details updated","Đã cập nhật thông tin nhân viên"],"password.reminder_enabled":["Password change reminder enabled","Đã bật lời nhắc đổi mật khẩu"],"password.reminder_cleared":["Password change reminder cleared","Đã hoàn tất lời nhắc đổi mật khẩu"],"password.link_requested":["Password email requested","Đã yêu cầu email mật khẩu"],"password.link_failed":["Password email request failed","Yêu cầu email mật khẩu chưa thành công"],"profile.photo_changed":["Profile photo updated","Đã cập nhật ảnh hồ sơ"],"enquiry.received":["New enquiry received","Đã nhận yêu cầu liên hệ mới"],"enquiry.status_changed":["Enquiry status changed","Đã đổi trạng thái yêu cầu"],"feedback.received":["New customer feedback","Phản hồi khách hàng mới"],"feedback.status_changed":["Feedback decision updated","Đã cập nhật xét duyệt phản hồi"],"commission.received":["New assistance record","Thông tin hỗ trợ mới"],"commission.status_changed":["Commission attribution updated","Đã cập nhật ghi nhận hoa hồng"]
};
