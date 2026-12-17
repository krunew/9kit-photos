/*
 * ตั้งค่าเว็บ — แก้ไฟล์นี้ไฟล์เดียวตอนเอาขึ้นเว็บ (ดูขั้นตอนใน DEPLOY.md)
 */
window.APP_CONFIG = {
  // ชื่องานที่แสดงบนหัวเว็บ
  EVENT_NAME: 'หารูปตัวเองในงานด้วยใบหน้า',

  // ที่เก็บโมเดล (ลงท้ายด้วย /)
  //   'models/'  = ไฟล์อยู่บนเว็บเดียวกัน
  //   'https://huggingface.co/<ชื่อผู้ใช้>/<ชื่อ repo>/resolve/main/'  = ฝากบน Hugging Face (แนะนำ ไฟล์ใหญ่ได้ ฟรี)
  MODEL_BASE: 'https://huggingface.co/9kitstudio/9kit-face-models/resolve/main/',

  // Google Drive — โฟลเดอร์รูปงานต้องแชร์แบบ "ทุกคนที่มีลิงก์ดูได้"
  DRIVE_FOLDER_ID: '1VrPG9RyN_7dxqLB-xuZyY8_JIWDgPmmG',   // โฟลเดอร์ "9KiTStudio" (ส่วนท้ายของลิงก์ drive.google.com/drive/folders/<ตรงนี้>)
  DRIVE_API_KEY: '',     // API key ที่จำกัดให้ใช้แค่ Google Drive API + โดเมนเว็บของคุณ

  // ที่อยู่ของ index.json (ข้อมูลใบหน้าของรูปทั้งงาน) ที่หน้าค้นหาจะโหลดอัตโนมัติ
  //   'drive'       = หาไฟล์ชื่อ index.json ในโฟลเดอร์ Drive ด้านบน (อัปเดตรูปใหม่ได้โดยไม่ต้องแก้เว็บ)
  //   'index.json'  = ไฟล์อยู่บนเว็บเดียวกัน
  //   ''            = ไม่โหลด (ใช้เฉพาะคลังในเบราว์เซอร์นี้)
  INDEX_URL: 'drive',
};
