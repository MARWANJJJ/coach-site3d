require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: {
    rejectUnauthorized: false,
  },
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 15000,
});

async function testConnection() {
  try {
    console.log('🔄 جاري اختبار الاتصال بـ Neon...\n');
    
    // Test 1: القراءة
    console.log('✓ اختبار 1: الاتصال الأساسي');
    const result = await pool.query('SELECT NOW()');
    console.log('✅ نجح! الوقت الحالي:', result.rows[0].now);
    
    // Test 2: إنشاء الجداول
    console.log('\n✓ اختبار 2: إنشاء جدول test');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS test_table (
        id SERIAL PRIMARY KEY,
        name TEXT,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    console.log('✅ تم إنشاء الجدول بنجاح');
    
    // Test 3: إدراج بيانات
    console.log('\n✓ اختبار 3: إدراج بيانات');
    const insertResult = await pool.query(
      'INSERT INTO test_table (name) VALUES ($1) RETURNING *',
      ['اختبار']
    );
    console.log('✅ تم الإدراج:', insertResult.rows[0]);
    
    // Test 4: استخراج البيانات
    console.log('\n✓ اختبار 4: استخراج البيانات');
    const selectResult = await pool.query('SELECT * FROM test_table');
    console.log('✅ عدد الصفوف:', selectResult.rows.length);
    console.log('البيانات:', selectResult.rows);
    
    // Test 5: حذف البيانات
    console.log('\n✓ اختبار 5: تنظيف الجدول');
    await pool.query('DROP TABLE IF EXISTS test_table');
    console.log('✅ تم حذف الجدول');
    
    console.log('\n🎉 جميع الاختبارات نجحت!');
    console.log('قاعدة البيانات تعمل بشكل صحيح ✅');
    
  } catch (error) {
    console.error('❌ خطأ في الاتصال:', error.message);
    console.error('\n📋 تفاصيل الخطأ:');
    console.error(error);
    
    console.log('\n🔍 نصائح للحل:');
    console.log('1. تأكد من ال .env file موجود ومحفوظ');
    console.log('2. تأكد من DATABASE_URL صحيح مع channel_binding=require');
    console.log('3. تأكد من Neon project نشط ولم يتم حذفه');
    console.log('4. جرب إعادة تشغيل الـ server');
    
  } finally {
    await pool.end();
    console.log('\n✓ تم إغلاق الاتصال');
  }
}

testConnection();