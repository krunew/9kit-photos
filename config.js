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
  // Google Cloud project "9kit-photos" › key "9kit-photos-web": จำกัดให้ใช้ได้แค่ Google Drive API
  // และเฉพาะเว็บ https://krunew.github.io/* กับ http://localhost:8765/* (key แบบนี้ออกแบบมาให้อยู่ในหน้าเว็บได้)
  DRIVE_API_KEY: 'AIzaSyBIIMFvZ7V-z_h5Nq5w1uLTObcrjVWYtD8',

  // ที่อยู่ของ index.json (ข้อมูลใบหน้าของรูปทั้งงาน) ที่หน้าค้นหาจะโหลดอัตโนมัติ
  //   'drive'       = หาไฟล์ชื่อ index.json ในโฟลเดอร์ Drive ด้านบน (อัปเดตรูปใหม่ได้โดยไม่ต้องแก้เว็บ)
  //   'index.json'  = ไฟล์อยู่บนเว็บเดียวกัน
  //   ''            = ไม่โหลด (ใช้เฉพาะคลังในเบราว์เซอร์นี้)
  INDEX_URL: 'drive',

  // ความแม่นยำค่าเริ่มต้นของทุกงาน (ค่าความเหมือนขั้นต่ำ 0–1; ตั้งแยกรายงานได้ในหน้าแอดมิน ▶ ตั้งค่างาน)
  MATCH_THRESHOLD: 0.40,

  // รหัสผ่านหน้าแอดมิน: เก็บแค่ค่าแฮช (PBKDF2) ไม่มีรหัสจริงในไฟล์
  // เปลี่ยนรหัส: python tools/make_admin_hash.py แล้ววางบรรทัดที่ได้แทนบรรทัดนี้ · ลบบรรทัดนี้ = ไม่ต้องใส่รหัส
  ADMIN_PASS: { salt: 'OGBy1tPk+eyTySxd3shesA==', iter: 310000, hash: '5YOIi1tvVicuhbqloPVEi6Vh7fpDN9y95C8CZRqpMis=' },
};
