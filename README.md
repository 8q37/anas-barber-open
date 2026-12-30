# Anas Barber

نظام حجز مواعيد للحلاقين بالعربية والإنجليزية. جرّبه محلياً ببيانات وهمية فقط. لا تحوّل أي مبلغ. تُحذف حجوزات التجربة عند إيقاف الخادم.

An Arabic-first appointment book for a single barber. Customers can choose a service and a Baghdad time slot in Arabic or English. A pending request holds the slot for 30 minutes while the owner checks the deposit manually. No payment is processed by the app.

## تجربة الحجز محلياً

استخدم Node.js بإصدار 22.13 أو أحدث مع npm. من مجلد المشروع، شغّل `npm test` للاختبار، ثم `npm start` لتشغيل الخادم. اترك نافذة الأوامر مفتوحة.

1. افتح [صفحة الحجز](http://127.0.0.1:8787) واختر خدمة وموعداً متاحاً بتوقيت بغداد. أرسل الطلب ببيانات وهمية.
2. افتح رابط إعداد الإدارة الذي يظهر في نافذة الأوامر في تبويب آخر. احتفظ بالرابط لنفسك واختر كلمة مرور مؤقتة من 12 محرفاً على الأقل.
3. راجع الطلب وأكّد الحجز تجريبياً من دون تحويل أي مبلغ. ألغِ الحجز، ثم حدّث صفحة الحجز واختر الخدمة والتاريخ نفسيهما. يُفترض أن يظهر الموعد متاحاً من جديد.

## Try it locally

Use Node.js 22.13 or newer with npm. No dependency installation or cloud account is required.

```sh
npm test
npm start
```

1. Open [the booking page](http://127.0.0.1:8787) and request an available slot using fictional details.
2. Open the private setup link printed in the terminal. Set a temporary password of at least 12 characters.
3. Review the request, simulate verification, then cancel the booking and refresh the booking page. The same slot should be available again for the same service and date.

The local SQLite database lives in memory. Stopping the process clears it. The demo displays DEMO instead of an account number and creates no WhatsApp link. Do not send money or enter real customer information.

## Code map

- `dist/` contains the editable client, translations and RTL styles. The server bundle is generated.
- `server/api.mjs` handles booking validation, time holds, manual confirmation and admin access.
- `migrations/0001_booking.sql` defines the booking tables and slot locks.
- `worker/app.mjs` serves the API and static files. Run `npm run build` to generate `dist/server/index.js`.
- `tests/` covers double booking, expiry, cancellation, phone normalization, admin permissions and asset delivery.

## Hosting notes

The local runner is for development only. For a Workers deployment, use HTTPS, apply the migration to a new D1 database and bind it as DB. Leave DEMO unset. Configure SHOP_WHATSAPP (international digits), DEPOSIT_ACCOUNT and a random ADMIN_SETUP_TOKEN of at least 32 characters as server secrets. Use password mode, initialize the owner through /admin.html and remove the setup token after enrollment. Never commit credentials or booking records. Review prices, retention, privacy notices and local payment instructions before accepting reservations.

## License and credits

MIT for the project code. The layout adapts [Lather](https://github.com/shellcat-com/lather) by Parable under MIT, see LICENSE.lather. IBM Plex Sans Arabic and Noto Naskh Arabic retain their own licenses under dist/third-party/fonts. The public edition replaces private shop media with the AB monogram.
