export const LANDLORD_BUCKET="landlord-files";
export const LANDLORD_MAX_FILE=5*1024*1024;
export const LANDLORD_MAX_TOTAL=25*1024*1024;
export const LANDLORD_MAX_FILES=6;
export const landlordMimeExtensions:Record<string,string>={"image/jpeg":"jpg","image/png":"png","image/webp":"webp","image/avif":"avif","application/pdf":"pdf"};
/** Whether these files stay within the upload limits. The server checks the same limits again. */
export function landlordFilesFit(files:{type:string;size:number}[]){
 return files.length<=LANDLORD_MAX_FILES&&files.every(file=>Object.hasOwn(landlordMimeExtensions,file.type)&&file.size>0&&file.size<=LANDLORD_MAX_FILE)
  &&files.reduce((sum,file)=>sum+file.size,0)<=LANDLORD_MAX_TOTAL;
}
export type LandlordFile={id:string;submission_id:string;storage_path:string;original_name:string;mime_type:string;size_bytes:number};
export type LandlordSubmission={id:string;owner_name:string;email:string;phone:string;address:string;district_slug:string|null;property_type:string;bedrooms:number;bathrooms:number|null;area_sqm:number|null;expected_rent:number|null;currency:string;message:string;status:string;assigned_to:string|null;staff_notes:string;listing_id:string|null;enquiry_id:string|null;created_at:string;updated_at:string};
export const landlordStatuses:Record<string,readonly[string,string]>={new:["New","Mới"],reviewing:["Reviewing","Đang xem xét"],needs_details:["Needs details","Cần thông tin"],ready:["Ready for a draft","Sẵn sàng tạo bản nháp"],converted:["Draft created","Đã tạo bản nháp"],declined:["Declined","Không tiếp nhận"],archived:["Archived","Đã lưu trữ"]};
export type UploadFile={id:string;path:string;name:string;type:string;size:number};
export type UploadPermit={v:1;id:string;expires:number;userId:string|null;files:UploadFile[]};
export type PreparedUpload={permit:string;expires:number;url:string;key:string;files:(UploadFile&{token:string})[]};
export const landlordErrors:Record<string,readonly[string,string]>={
 invalid:["Check the property details and file limits, then try again.","Kiểm tra thông tin bất động sản và giới hạn tệp, rồi thử lại."],
 session:["Your session changed. Sign in again or reload before submitting.","Phiên đăng nhập đã thay đổi. Đăng nhập lại hoặc tải lại trước khi gửi."],
 expired:["The upload session expired. Submit again to start a new upload.","Phiên tải tệp đã hết hạn. Gửi lại để bắt đầu phiên tải mới."],
 files:["Some files could not be verified. Retry the submission; your details are still here.","Chưa xác minh được một số tệp. Thử gửi lại; thông tin của bạn vẫn được giữ."],
 rate:["Too many upload sessions. Please try tomorrow or contact Gary Home.","Đã vượt giới hạn phiên tải tệp. Vui lòng thử vào ngày mai hoặc liên hệ Gary Home."],
 unavailable:["Property introductions are temporarily unavailable. Please contact Gary Home or try again later.","Chức năng giới thiệu nhà tạm thời chưa khả dụng. Vui lòng liên hệ Gary Home hoặc thử lại sau."],
 connection:["The connection was interrupted. Retry to check and complete this submission.","Kết nối bị gián đoạn. Thử lại để kiểm tra và hoàn tất lần gửi này."],
 upload:["An upload was interrupted. Retry to continue with the same files.","Tải tệp bị gián đoạn. Thử lại để tiếp tục với các tệp hiện tại."]
};
export function safeLandlordFilename(name:string){return name.replace(/[\x00-\x1f\x7f/\\]/g,"_").trim().slice(0,160)||"attachment";}
