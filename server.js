import 'dotenv/config.js';
import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import bcryptjs from 'bcryptjs';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import webPush from 'web-push';
import pkg from 'pg';
import path from 'path';
import { fileURLToPath } from 'url';

const { Pool } = pkg;

// ============================================
// 🔧 المسار الحالي
// ============================================
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ============================================
// 🔑 متغيرات البيئة
// ============================================
const PORT = process.env.PORT || 3000;
const DATABASE_URL = process.env.DATABASE_URL;
const JWT_SECRET = process.env.JWT_SECRET || 'sk_live_4f8d9b2c1e5a7f3d9c8b2a1e5f7d9c8b2a1e5f7d9c8b2a1e5f7d9c8b2a1e5f';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'aya83493@gmail.com';
const ADMIN_PASS = process.env.ADMIN_PASS || 'panda9994440';
const NODE_ENV = process.env.NODE_ENV || 'development';
const CLIENT_URL = process.env.CLIENT_URL || (NODE_ENV === 'production' ? 'https://example.vercel.app' : 'http://localhost:3000');
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY;
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:admin@example.com';

if (!DATABASE_URL) {
  console.error('❌ خطأ: DATABASE_URL لم يتم تعيينه');
  process.exit(1);
}

// ============================================
// 📊 إعداد قاعدة البيانات
// ============================================
const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 15000,
});

pool.on('error', (err) => {
  console.error('❌ خطأ في Pool:', err);
});

// ============================================
// 🔔 إعداد Web Push
// ============================================
if (VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY) {
  webPush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  console.log('✅ Web Push مفعل');
} else {
  console.warn('⚠️  تحذير: VAPID keys غير موجودة - Web Push معطل');
}

// ============================================
// 🚀 إعداد التطبيق
// ============================================
const app = express();

// Middleware
app.use(cors({
  origin: CLIENT_URL,
  credentials: true,
}));

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
}));

app.set('trust proxy', 1);

// خدمة الملفات الثابتة
app.use(express.static(path.join(__dirname)));

// تسديل الطلبات الأساسية إلى index.html
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'), (err) => {
    if (err) {
      console.error('Error sending index.html:', err);
      res.status(500).send('Error loading page');
    }
  });
});

// ============================================
// 🧱 إنشاء الجداول
// ============================================
async function initializeDatabase() {
  try {
    // جدول المستخدمين
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        name TEXT,
        password TEXT NOT NULL,
        role TEXT DEFAULT 'user',
        created_at TIMESTAMP DEFAULT NOW()
      );
    `);

    // جدول الاشتراكات
    await pool.query(`
      CREATE TABLE IF NOT EXISTS subscriptions (
        id SERIAL PRIMARY KEY,
        email TEXT NOT NULL,
        full_name TEXT NOT NULL,
        phone TEXT NOT NULL,
        package TEXT NOT NULL,
        duration TEXT NOT NULL,
        price TEXT NOT NULL,
        training_days TEXT NOT NULL,
        weight TEXT NOT NULL,
        goal TEXT NOT NULL,
        injuries TEXT,
        body_photo BYTEA,
        transaction_id TEXT NOT NULL UNIQUE,
        transaction_photo BYTEA,
        status TEXT DEFAULT 'pending',
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP
      );
    `);

    // جدول push subscriptions
    await pool.query(`
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL,
        endpoint TEXT UNIQUE NOT NULL,
        keys JSONB NOT NULL,
        created_at TIMESTAMP DEFAULT NOW(),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
    `);

    // إنشاء الفهارس
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_subscriptions_email ON subscriptions(email);
      CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON subscriptions(status);
      CREATE INDEX IF NOT EXISTS idx_subscriptions_phone ON subscriptions(phone);
      CREATE INDEX IF NOT EXISTS idx_subscriptions_full_name ON subscriptions(full_name);
      CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id ON push_subscriptions(user_id);
    `);

    // التحقق من وجود حساب المدير
    const adminExists = await pool.query(
      'SELECT * FROM users WHERE email = $1 AND role = $2',
      [ADMIN_EMAIL, 'admin']
    );

    if (adminExists.rows.length === 0) {
      const hashedPass = await bcryptjs.hash(ADMIN_PASS, 10);
      await pool.query(
        'INSERT INTO users (email, name, password, role) VALUES ($1, $2, $3, $4)',
        [ADMIN_EMAIL, 'مدير النظام', hashedPass, 'admin']
      );
      console.log('✅ تم إنشاء حساب المدير');
    }

    console.log('✅ جداول قاعدة البيانات جاهزة');
  } catch (err) {
    console.error('❌ خطأ في إنشاء الجداول:', err.message);
    if (NODE_ENV === 'production') process.exit(1);
  }
}

initializeDatabase();

// ============================================
// 📌 Rate Limiters
// ============================================
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { ok: false, message: 'محاولات دخول كثيرة، حاول لاحقاً' },
  skip: (req) => NODE_ENV === 'development',
});

const subscriptionLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  message: { ok: false, message: 'عدد طلبات كثير، حاول لاحقاً' },
  skip: (req) => NODE_ENV === 'development',
});

// ============================================
// 🔐 Middleware
// ============================================
function requireAuth(req, res, next) {
  const auth = req.headers.authorization || '';
  const parts = auth.split(' ');

  if (parts.length !== 2 || parts[0] !== 'Bearer') {
    return res.status(401).json({ ok: false, message: 'missing token' });
  }

  try {
    const payload = jwt.verify(parts[1], JWT_SECRET);
    req.user = payload;
    next();
  } catch (err) {
    return res.status(401).json({ ok: false, message: 'invalid token' });
  }
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ ok: false, message: 'forbidden' });
  }
  next();
}

// ============================================
// 🔔 Web Push Functions
// ============================================
async function sendNotificationToAdmin(title, body, data) {
  try {
    const result = await pool.query(
      `SELECT ps.* FROM push_subscriptions ps 
       JOIN users u ON ps.user_id = u.id 
       WHERE u.role = 'admin'`
    );

    const subscriptions = result.rows;
    if (subscriptions.length === 0) return;

    const promises = subscriptions.map(async (sub) => {
      try {
        await webPush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: sub.keys
          },
          JSON.stringify({ title, body, data })
        );
      } catch (err) {
        if (err.statusCode === 410 || err.statusCode === 404) {
          await pool.query(
            'DELETE FROM push_subscriptions WHERE id = $1',
            [sub.id]
          );
        }
        console.error('Push notification error:', err.message);
      }
    });

    await Promise.allSettled(promises);
  } catch (err) {
    console.error('Send notification error:', err);
  }
}

async function sendNotificationToUser(userId, title, body, data) {
  try {
    const result = await pool.query(
      'SELECT * FROM push_subscriptions WHERE user_id = $1',
      [userId]
    );

    const subscriptions = result.rows;
    if (subscriptions.length === 0) return;

    const promises = subscriptions.map(async (sub) => {
      try {
        await webPush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: sub.keys
          },
          JSON.stringify({ title, body, data })
        );
      } catch (err) {
        if (err.statusCode === 410 || err.statusCode === 404) {
          await pool.query(
            'DELETE FROM push_subscriptions WHERE id = $1',
            [sub.id]
          );
        }
      }
    });

    await Promise.allSettled(promises);
  } catch (err) {
    console.error('Send user notification error:', err);
  }
}

// ============================================
// 🔑 المصادقة
// ============================================
app.post('/api/users/login', authLimiter, async (req, res) => {
  const { email, password } = req.body || {};

  if (!email || !password) {
    return res.status(400).json({ 
      ok: false, 
      message: 'البريد والرمز مطلوب' 
    });
  }

  try {
    const result = await pool.query(
      'SELECT * FROM users WHERE LOWER(email) = LOWER($1)',
      [email]
    );

    const user = result.rows[0];
    if (!user) {
      return res.status(401).json({ 
        ok: false, 
        message: 'بيانات دخول غير صحيحة' 
      });
    }

    const isValid = await bcryptjs.compare(password, user.password);
    if (!isValid) {
      return res.status(401).json({ 
        ok: false, 
        message: 'بيانات دخول غير صحيحة' 
      });
    }

    const token = jwt.sign(
      { 
        email: user.email, 
        id: user.id, 
        role: user.role, 
        name: user.name 
      },
      JWT_SECRET, 
      { expiresIn: '24h' }
    );

    res.json({ 
      ok: true, 
      token, 
      role: user.role,
      name: user.name,
      email: user.email,
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ ok: false, message: 'خطأ في قاعدة البيانات' });
  }
});

app.post('/api/users/register', async (req, res) => {
  const { email, password, name } = req.body || {};

  if (!email || !password) {
    return res.status(400).json({ 
      ok: false, 
      message: 'البريد والرمز مطلوب' 
    });
  }

  if (password.length < 6) {
    return res.status(400).json({ 
      ok: false, 
      message: 'كلمة المرور يجب أن تكون 6 أحرف على الأقل' 
    });
  }

  try {
    const hashed = await bcryptjs.hash(password, 10);
    const result = await pool.query(
      'INSERT INTO users (email, name, password, role) VALUES (LOWER($1), $2, $3, $4) RETURNING *',
      [email, name || 'مستخدم', hashed, 'user']
    );

    const user = result.rows[0];
    const token = jwt.sign(
      { email: user.email, id: user.id, role: user.role, name: user.name },
      JWT_SECRET, 
      { expiresIn: '24h' }
    );

    res.status(201).json({ 
      ok: true, 
      token, 
      role: user.role,
    });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ 
        ok: false, 
        message: 'البريد مسجل بالفعل' 
      });
    }
    console.error('Register error:', err);
    res.status(500).json({ ok: false, message: 'خطأ في التسجيل' });
  }
});

// ============================================
// 🔑 تغيير كلمة المرور
// ============================================
app.post('/api/users/change-password', requireAuth, requireAdmin, async (req, res) => {
  const { oldPassword, newPassword } = req.body || {};

  if (!oldPassword || !newPassword) {
    return res.status(400).json({ 
      ok: false, 
      message: 'كلمة المرور القديمة والجديدة مطلوبة' 
    });
  }

  if (newPassword.length < 6) {
    return res.status(400).json({ 
      ok: false, 
      message: 'كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل' 
    });
  }

  try {
    const result = await pool.query(
      'SELECT * FROM users WHERE id = $1',
      [req.user.id]
    );

    const user = result.rows[0];
    if (!user) {
      return res.status(404).json({ 
        ok: false, 
        message: 'المستخدم غير موجود' 
      });
    }

    const isValid = await bcryptjs.compare(oldPassword, user.password);
    if (!isValid) {
      return res.status(401).json({ 
        ok: false, 
        message: 'كلمة المرور القديمة غير صحيحة' 
      });
    }

    const hashedNewPassword = await bcryptjs.hash(newPassword, 10);
    await pool.query(
      'UPDATE users SET password = $1 WHERE id = $2',
      [hashedNewPassword, req.user.id]
    );

    res.json({ 
      ok: true, 
      message: 'تم تغيير كلمة المرور بنجاح' 
    });
  } catch (err) {
    console.error('Change password error:', err);
    res.status(500).json({ ok: false, message: 'خطأ في تغيير كلمة المرور' });
  }
});

// ============================================
// 📧 تغيير البريد الإلكتروني
// ============================================
app.post('/api/users/change-email', requireAuth, requireAdmin, async (req, res) => {
  const { newEmail, password } = req.body || {};

  if (!newEmail || !password) {
    return res.status(400).json({ 
      ok: false, 
      message: 'البريد الإلكتروني الجديد وكلمة المرور مطلوبة' 
    });
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(newEmail)) {
    return res.status(400).json({ 
      ok: false, 
      message: 'تنسيق البريد الإلكتروني غير صحيح' 
    });
  }

  try {
    const result = await pool.query(
      'SELECT * FROM users WHERE id = $1',
      [req.user.id]
    );

    const user = result.rows[0];
    if (!user) {
      return res.status(404).json({ 
        ok: false, 
        message: 'المستخدم غير موجود' 
      });
    }

    const isValid = await bcryptjs.compare(password, user.password);
    if (!isValid) {
      return res.status(401).json({ 
        ok: false, 
        message: 'كلمة المرور غير صحيحة' 
      });
    }

    const lowerEmail = newEmail.toLowerCase();
    const updateResult = await pool.query(
      'UPDATE users SET email = $1 WHERE id = $2 RETURNING *',
      [lowerEmail, req.user.id]
    );

    const updatedUser = updateResult.rows[0];

    const newToken = jwt.sign(
      { 
        email: updatedUser.email, 
        id: updatedUser.id, 
        role: updatedUser.role, 
        name: updatedUser.name 
      },
      JWT_SECRET, 
      { expiresIn: '24h' }
    );

    res.json({ 
      ok: true, 
      message: 'تم تغيير البريد الإلكتروني بنجاح',
      newEmail: updatedUser.email,
      token: newToken
    });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ 
        ok: false, 
        message: 'البريد الإلكتروني مسجل بالفعل' 
      });
    }
    console.error('Change email error:', err);
    res.status(500).json({ ok: false, message: 'خطأ في تغيير البريد الإلكتروني' });
  }
});

// ============================================
// 📋 الاشتراكات
// ============================================
app.post('/api/subscriptions', subscriptionLimiter, async (req, res) => {
  const { 
    email, fullName, phone, package: pkg, duration, price,
    trainingDays, weight, goal, injuries,
    bodyPhoto, transactionId, transactionPhoto
  } = req.body;

  if (!email || !fullName || !phone || !pkg || !duration || !price || 
      !trainingDays || !weight || !goal || !transactionId || !bodyPhoto || !transactionPhoto) {
    return res.status(400).json({ ok: false, message: 'جميع الحقول مطلوبة' });
  }

  try {
    const bodyPhotoBuffer = Buffer.from(
      bodyPhoto.includes(',') ? bodyPhoto.split(',')[1] : bodyPhoto, 
      'base64'
    );
    const transferPhotoBuffer = Buffer.from(
      transactionPhoto.includes(',') ? transactionPhoto.split(',')[1] : transactionPhoto, 
      'base64'
    );

    const result = await pool.query(
      `INSERT INTO subscriptions (
        email, full_name, phone, package, duration, price, 
        training_days, weight, goal, injuries, body_photo, 
        transaction_id, transaction_photo
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING id, email, full_name, phone, package, duration, price, status, created_at`,
      [
        email.toLowerCase(), 
        fullName, 
        phone, 
        pkg, 
        duration, 
        price,
        trainingDays, 
        weight, 
        goal, 
        injuries || 'لا توجد',
        bodyPhotoBuffer,
        transactionId,
        transferPhotoBuffer
      ]
    );

    sendNotificationToAdmin(
      'طلب اشتراك جديد 🎉',
      `طلب جديد من ${fullName}`,
      { type: 'new_subscription', subscriptionId: result.rows[0].id }
    ).catch(err => console.error('Notification error:', err));

    res.status(201).json({ 
      ok: true, 
      entry: result.rows[0],
      message: '✅ تم حفظ الطلب بنجاح' 
    });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ 
        ok: false, 
        message: 'عملية التحويل مسجلة بالفعل' 
      });
    }
    console.error('Subscription insert error:', err);
    res.status(500).json({ ok: false, message: 'خطأ في حفظ الطلب' });
  }
});

app.get('/api/subscriptions/:id/images', requireAuth, async (req, res) => {
  const { id } = req.params;
  const { type } = req.query;

  if (!type || !['body', 'transfer'].includes(type)) {
    return res.status(400).json({ ok: false, message: 'نوع صورة غير صحيح' });
  }

  try {
    const result = await pool.query(
      'SELECT body_photo, transaction_photo FROM subscriptions WHERE id = $1',
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ ok: false, message: 'الطلب غير موجود' });
    }

    const photoBuffer = type === 'transfer' 
      ? result.rows[0].transaction_photo 
      : result.rows[0].body_photo;

    if (!photoBuffer) {
      return res.status(404).json({ ok: false, message: 'الصورة غير موجودة' });
    }

    const base64 = photoBuffer.toString('base64');
    res.json({ ok: true, image: `data:image/jpeg;base64,${base64}` });
  } catch (err) {
    console.error('Image fetch error:', err);
    res.status(500).json({ ok: false, message: 'خطأ في جلب الصورة' });
  }
});

app.get('/api/subscriptions/me', requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, email, full_name, phone, package, duration, price, 
              training_days, weight, goal, injuries, status, created_at 
       FROM subscriptions WHERE LOWER(email) = LOWER($1) ORDER BY created_at DESC`,
      [req.user.email]
    );
    res.json({ ok: true, list: result.rows });
  } catch (err) {
    console.error('Fetch user subscriptions error:', err);
    res.status(500).json({ ok: false, message: 'خطأ في قاعدة البيانات' });
  }
});

app.get('/api/subscriptions', requireAuth, requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT 
        id, email, full_name, phone, package, duration, price, 
        training_days, weight, goal, injuries, transaction_id, status, 
        created_at, 
        CASE WHEN body_photo IS NOT NULL THEN true ELSE false END as has_body_photo,
        CASE WHEN transaction_photo IS NOT NULL THEN true ELSE false END as has_transaction_photo
       FROM subscriptions ORDER BY created_at DESC LIMIT 500`
    );
    res.json({ ok: true, list: result.rows });
  } catch (err) {
    console.error('Fetch all subscriptions error:', err);
    res.status(500).json({ ok: false, message: 'خطأ في قاعدة البيانات' });
  }
});

app.post('/api/subscriptions/:id/status', requireAuth, requireAdmin, async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;

  if (!['pending', 'accepted', 'rejected'].includes(status)) {
    return res.status(400).json({ ok: false, message: 'حالة غير صحيحة' });
  }

  try {
    const result = await pool.query(
      'UPDATE subscriptions SET status=$1, updated_at=NOW() WHERE id=$2 RETURNING *',
      [status, id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ ok: false, message: 'الطلب غير موجود' });
    }

    const subscription = result.rows[0];
    
    if (status === 'accepted') {
      sendNotificationToAdmin(
        'تم قبول طلب ✅',
        `تم قبول طلب ${subscription.full_name}`,
        { type: 'status_update', subscriptionId: id }
      ).catch(err => console.error('Notification error:', err));
    } else if (status === 'rejected') {
      sendNotificationToAdmin(
        'تم رفض طلب ❌',
        `تم رفض طلب ${subscription.full_name}`,
        { type: 'status_update', subscriptionId: id }
      ).catch(err => console.error('Notification error:', err));
    }

    res.json({ ok: true, entry: result.rows[0] });
  } catch (err) {
    console.error('Update status error:', err);
    res.status(500).json({ ok: false, message: 'خطأ في التحديث' });
  }
});

// ============================================
// 🗑️ حذف الطلب (جديد)
// ============================================
app.delete('/api/subscriptions/:id', requireAuth, requireAdmin, async (req, res) => {
  const { id } = req.params;

  try {
    const checkResult = await pool.query(
      'SELECT status FROM subscriptions WHERE id = $1',
      [id]
    );

    if (checkResult.rows.length === 0) {
      return res.status(404).json({ ok: false, message: 'الطلب غير موجود' });
    }

    const subscription = checkResult.rows[0];
    if (subscription.status !== 'rejected') {
      return res.status(400).json({ 
        ok: false, 
        message: 'يمكن حذف الطلبات المرفوضة فقط' 
      });
    }

    const result = await pool.query(
      'DELETE FROM subscriptions WHERE id = $1 RETURNING id',
      [id]
    );

    res.json({ 
      ok: true, 
      message: 'تم حذف الطلب بنجاح',
      deletedId: result.rows[0].id 
    });
  } catch (err) {
    console.error('Delete subscription error:', err);
    res.status(500).json({ ok: false, message: 'خطأ في حذف الطلب' });
  }
});

// ============================================
// 🔔 Web Push Endpoints
// ============================================
app.get('/api/push/vapid-public-key', (req, res) => {
  if (!VAPID_PUBLIC_KEY) {
    return res.status(400).json({ ok: false, message: 'Web Push غير مفعل' });
  }
  res.json({ ok: true, publicKey: VAPID_PUBLIC_KEY });
});

app.post('/api/push/subscribe', requireAuth, requireAdmin, async (req, res) => {
  const { endpoint, keys } = req.body;

  if (!endpoint || !keys) {
    return res.status(400).json({ ok: false, message: 'بيانات غير كاملة' });
  }

  try {
    await pool.query(
      `INSERT INTO push_subscriptions (user_id, endpoint, keys)
       VALUES ($1, $2, $3)
       ON CONFLICT (endpoint) DO UPDATE SET keys = $3, created_at = NOW()`,
      [req.user.id, endpoint, JSON.stringify(keys)]
    );

    res.json({ ok: true, message: 'تم حفظ الاشتراك بنجاح' });
  } catch (err) {
    console.error('Subscribe error:', err);
    res.status(500).json({ ok: false, message: 'خطأ في حفظ الاشتراك' });
  }
});

app.post('/api/push/unsubscribe', requireAuth, async (req, res) => {
  const { endpoint } = req.body;

  if (!endpoint) {
    return res.status(400).json({ ok: false, message: 'endpoint مطلوب' });
  }

  try {
    await pool.query(
      'DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2',
      [endpoint, req.user.id]
    );

    res.json({ ok: true, message: 'تم إلغاء الاشتراك' });
  } catch (err) {
    console.error('Unsubscribe error:', err);
    res.status(500).json({ ok: false, message: 'خطأ في إلغاء الاشتراك' });
  }
});

// ============================================
// 🧪 الاختبار
// ============================================
app.get('/api/ping', (req, res) => {
  res.json({ ok: true, message: 'Server is running ✅' });
});

app.get('/api/config', (req, res) => {
  res.json({ 
    ok: true, 
    env: NODE_ENV,
    admin_email: ADMIN_EMAIL,
    port: PORT,
    client_url: CLIENT_URL
  });
});

// ============================================
// 🌐 Fallback للملفات الثابتة (SPA Routing)
// ============================================
app.get('*', (req, res) => {
  if (req.path.startsWith('/api')) {
    return res.status(404).json({ ok: false, message: 'API endpoint not found' });
  }
  
  res.sendFile(path.join(__dirname, 'index.html'), (err) => {
    if (err) {
      res.status(404).json({ ok: false, message: 'File not found' });
    }
  });
});

// ============================================
// 🚀 تشغيل السيرفر
// ============================================
app.listen(PORT, () => {
  console.log(`
    ╔═══════════════════════════════════════╗
    ║  🔥 كوتش الجيم أونلاين - السيرفر   ║
    ╚═══════════════════════════════════════╝
    
    ✅ السيرفر يعمل على: http://localhost:${PORT}
    🌍 البيئة: ${NODE_ENV}
    📧 بريد المدير: ${ADMIN_EMAIL}
    🔔 Web Push: ${VAPID_PUBLIC_KEY ? '✅ مفعل' : '⚠️  معطل'}
    🔐 الحالة: جاهز للإنتاج
  `);
});