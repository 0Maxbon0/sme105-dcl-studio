# EscortScope 2.7.0 (41) · SME105 v37

## تجربة سريعة

- المعاينة من غير عربية أو ESP32 متاحة من Live → Instrument cluster → Preview → Play gauges. الأرقام هنا تجريبية.
- للقراءة الحقيقية، لازم الفريم وير يعلن دعم DASH. وإنت راكن، اختار Live → DASH → Start DASH وأكّد البدء. هتفتح شاشة العدادات. الخروج من الشاشة بيرجعك لـ Live. لإنهاء القراءة استخدم Stop.
- النسخة دي تجريبية. ماتستخدمش التطبيق وإنت سايق، وماتعتمدش عليه بدل عدادات العربية. مفيش اختبار على العربية للإصدار ده.
- ملف APK نسخة debug. ملفا BIN بديلان حسب اتصال البورد الحالي. كل ملف صورة للتطبيق فقط، مش صورة فلاش كاملة. ماتستخدمش الملفين مع بعض، وماتكتبش أي ملف منهم عند العنوان صفر.
- الملفات اللي اسمها cluster وlive صور محاكاة. ملف bench.json لقياس واجهة المتصفح على الكمبيوتر فقط.

## Engineering notes

DASH uses ARM_DASH and READ_DASH with the existing diagnostic read sequence and physical timing. The bridge must advertise dash=1. Legacy profiles keep their own maps. No calibration write is involved.

N and VS occupy the first two data positions in every usable frame. The spare position rotates LOAD, APT, ECT and VBAT. The nominal 360 ms schedule has 15 opportunities for each main signal, usually 22.5 ms apart with one 45 ms interval around reserved frame zero. The average is 24 ms per signal. ECU refresh, link losses, scheduling and display latency can change the observed result.

DASH batches short bridge messages, decodes complete data words immediately and batches recording work. Updated numbers appear immediately. A 105 ms directional movement settles occasional changes and stays quiet in fast bursts. Reduced motion is respected.

## Verification scope

The firmware builds cover both Wi-Fi and BLE. Tests include host logic, mapping and timing, captured-format synthetic frames, application decoding and exports, Android unit tests and simulated BLE controls. Desktop browser checks cover six viewport sizes. The benchmark covers the next animation-frame DOM update with simulated data. It excludes the ECU, radio and physical display. No real vehicle, board flash, phone installation or phone runtime test is implied.
