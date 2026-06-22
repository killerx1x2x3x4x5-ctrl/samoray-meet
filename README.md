# SAMORAY Meet MVP v5 — Shared Rooms

هذه النسخة تصلح مشكلة دخول الجوال على غرفة فارغة بشرط تشغيل Backend.

## أهم نقطة
لو رفعت ملفات HTML فقط على Hostinger داخل public_html، سيعمل الشكل فقط، لكن لن يرى الجوال اللابتوب.
يجب تشغيل Node.js Backend الموجود داخل مجلد backend حتى يعمل Socket.IO و WebRTC signaling.

## اختبار سريع
بعد تشغيل Backend افتح:

/api/health

يجب أن يرجع:

{ "ok": true, "service": "SAMORAY Meet Backend", "socket": true }

## التشغيل المحلي

cd backend
npm install
npm start

ثم افتح:

http://localhost:4000/meeting.html

افتح رابط العميل من جهاز ثاني على نفس الشبكة باستخدام IP الكمبيوتر وليس localhost.
مثال:

http://192.168.1.20:4000/meeting.html?room=SM-12345&join=guest

## على الاستضافة
الأفضل تشغيل الموقع من نفس Backend Node.js.
إذا كانت الواجهة على دومين والـ Backend على دومين ثاني، افتح meeting.html وعدل:

window.SAMORAY_SIGNALING_URL = 'https://backend-domain.com';

## إذا ظهر الطرفان في النشاط لكن الفيديو لا يظهر
هذا غالبًا بسبب الشبكات أو بيانات الجوال. تحتاج TURN Server وتضع بياناته في backend/.env:

TURN_URL=
TURN_USERNAME=
TURN_CREDENTIAL=

بدون TURN قد يعمل الاتصال في بعض الشبكات ويفشل في شبكات أخرى.
