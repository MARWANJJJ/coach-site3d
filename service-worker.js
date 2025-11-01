// ============================================
// 🔔 Service Worker - معالج الإشعارات
// ============================================

const CACHE_NAME = 'gym-coach-v1';

// ============================================
// 📥 استقبال الإشعارات (Push Event)
// ============================================
self.addEventListener('push', (event) => {
  console.log('📬 تم استقبال إشعار:', event);

  let notificationData = {
    title: '🔔 إشعار جديد',
    body: 'لديك إشعار جديد من كوتش الجيم',
    data: {}
  };

  // محاولة استخراج البيانات من الإشعار
  if (event.data) {
    try {
      notificationData = event.data.json();
    } catch (err) {
      console.error('❌ خطأ في قراءة بيانات الإشعار:', err);
      notificationData.body = event.data.text();
    }
  }

  // عرض الإشعار
  event.waitUntil(
    self.registration.showNotification(notificationData.title, {
      body: notificationData.body,
      icon: '/icon.png',
      badge: '/badge.png',
      tag: notificationData.data?.type || 'default',
      requireInteraction: true,
      data: notificationData.data || {},
      actions: [
        {
          action: 'open',
          title: '🔓 فتح'
        },
        {
          action: 'close',
          title: '❌ إغلاق'
        }
      ]
    })
  );
});

// ============================================
// 👆 النقر على الإشعار (Notification Click)
// ============================================
self.addEventListener('notificationclick', (event) => {
  console.log('👆 تم النقر على الإشعار:', event.notification.data);

  // أغلق الإشعار
  event.notification.close();

  // إذا كان Action "close"، لا تفعل شيء
  if (event.action === 'close') {
    return;
  }

  const notificationData = event.notification.data;
  let urlToOpen = '/';

  // حدد الرابط حسب نوع الإشعار
  if (notificationData.type === 'new_subscription') {
    urlToOpen = '/#admin';
  } else if (notificationData.type === 'status_update') {
    urlToOpen = '/#admin';
  }

  // افتح أو ركز على النافذة
  event.waitUntil(
    clients.matchAll({
      type: 'window',
      includeUncontrolled: true
    }).then((clientList) => {
      // تحقق إذا كانت هناك نافذة مفتوحة بالفعل
      for (let i = 0; i < clientList.length; i++) {
        const client = clientList[i];
        if (client.url === urlToOpen && 'focus' in client) {
          return client.focus();
        }
      }
      // إذا لم توجد نافذة، افتح واحدة جديدة
      if (clients.openWindow) {
        return clients.openWindow(urlToOpen);
      }
    })
  );
});

// ============================================
// 🔘 الإغلاق (Notification Close)
// ============================================
self.addEventListener('notificationclose', (event) => {
  console.log('❌ تم إغلاق الإشعار:', event.notification.tag);
});

// ============================================
// 💾 التثبيت (Install Event)
// ============================================
self.addEventListener('install', (event) => {
  console.log('📦 تم تثبيت Service Worker');

  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      console.log('✅ تم إنشاء Cache');
      return cache.addAll([
        '/',
        '/index.html'
      ]).catch(err => {
        console.warn('⚠️ تحذير: لم يتم تخزين بعض الملفات:', err);
      });
    })
  );

  // تفعيل Service Worker فوراً بدلاً من الانتظار
  self.skipWaiting();
});

// ============================================
// 🔄 التفعيل (Activate Event)
// ============================================
self.addEventListener('activate', (event) => {
  console.log('✨ تم تفعيل Service Worker');

  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((cacheName) => cacheName !== CACHE_NAME)
          .map((cacheName) => {
            console.log('🗑️ حذف Cache قديم:', cacheName);
            return caches.delete(cacheName);
          })
      );
    })
  );

  // السيطرة على جميع الصفحات المفتوحة
  self.clients.claim();
});

// ============================================
// 🌐 التعامل مع الطلبات (Fetch Event)
// ============================================
self.addEventListener('fetch', (event) => {
  // لا نخزّن الطلبات للـ API
  if (event.request.url.includes('/api')) {
    return;
  }

  event.respondWith(
    caches.match(event.request).then((response) => {
      // إذا كانت الملفات موجودة في الـ Cache، أرجعها
      if (response) {
        return response;
      }

      // وإلا حاول جلبها من الإنترنت
      return fetch(event.request)
        .then((response) => {
          // تأكد من أن الاستجابة صحيحة
          if (!response || response.status !== 200 || response.type === 'error') {
            return response;
          }

          // خزّن الملف الجديد
          const responseToCache = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseToCache);
          });

          return response;
        })
        .catch(() => {
          // في حالة عدم الاتصال بالإنترنت، أرجع الملف من الـ Cache
          return caches.match(event.request).then((cachedResponse) => {
            return cachedResponse || new Response('لا توجد اتصال بالإنترنت', {
              status: 503,
              statusText: 'Service Unavailable'
            });
          });
        });
    })
  );
});

// ============================================
// 📢 معالج الرسائل (Message Handler)
// ============================================
self.addEventListener('message', (event) => {
  console.log('📨 رسالة من الفرونت اند:', event.data);

  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

console.log('✅ Service Worker جاهز!');