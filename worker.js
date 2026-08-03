// بيانات تطبيق سلة الخاص بك
const SALLA_CLIENT_ID = 'dc613a05-6f01-4a45-9abe-a4c7dfc377f1';
const SALLA_CLIENT_SECRET = '610e887285fa12bc20e26ff2a7b9bcfeceea91cbdc61e92a196af4e63eb019a5';

// هامش المصنعية لجرام الذهب في متجرك (بالريال السعودي)
const customMarkup24 = 9.5;
const customMarkup21 = 7.84;
const customMarkup18 = 6.36;

export default {
  // 1. تشغيل تلقائي عبر المؤقت الزمني (Cron Trigger)
  async scheduled(event, env, ctx) {
    ctx.waitUntil(updateSallaProducts(env));
  },

  // 2. تشغيل يدوي أو استقبال الـ Webhook من سلة
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // استقبال التوكين التلقائي من سلة عند التثبيت
    if (request.method === 'POST' && url.pathname === '/webhook/salla') {
      try {
        const body = await request.json();
        if (body.event === 'app.store.authorize' && body.data?.access_token) {
          const accessToken = body.data.access_token;
          const refreshToken = body.data.refresh_token;

          // التخزين في KV إذا كان معرفاً
          const kv = env.SALLA_KV || env.SALLA_TOKENS;
          if (kv) {
            await kv.put('ACCESS_TOKEN', accessToken);
            if (refreshToken) await kv.put('REFRESH_TOKEN', refreshToken);
          }

          return new Response(JSON.stringify({ success: true, message: 'Token saved successfully' }), {
            status: 200,
            headers: { 'content-type': 'application/json' }
          });
        }
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), { status: 400 });
      }
    }

    // عند طلب الصفحة مباشرة من المتصفح لعمل تحديث فوري للأسعار
    const result = await updateSallaProducts(env);
    return new Response(JSON.stringify(result, null, 2), {
      status: result.success ? 200 : 400,
      headers: { 'content-type': 'application/json;charset=UTF-8' }
    });
  }
};

// ==========================================
// دالة جلب أسعار الذهب وتحديث منتجات سلة
// ==========================================
async function updateSallaProducts(env) {
  try {
    // جلب التوكين من المتغيرات البيئية أو من الـ KV
    const kv = env.SALLA_KV || env.SALLA_TOKENS;
    let token = env.SALLA_ACCESS_TOKEN;

    if (!token && kv) {
      token = await kv.get('ACCESS_TOKEN');
    }

    if (!token) {
      return {
        success: false,
        message: 'خطأ: لم يتم العثور على رمز الوصول (SALLA_ACCESS_TOKEN) في المتغيرات أو الـ KV'
      };
    }

    // 1. جلب سعر أونصة الذهب عالمياً بالدولار
    const goldRes = await fetch('https://api.gold-api.com/price/XAU');
    const goldData = await goldRes.json();
    const goldOunceUSD = goldData.price;

    // حساب سعر الجرام بالريال السعودي (سعر الصرف 3.75)
    const usdToSar = 3.75;
    const baseGram24 = (goldOunceUSD / 31.1034768) * usdToSar;
    
    // إضافة مصنعية التاجر
    const price24 = (baseGram24 + customMarkup24).toFixed(2);
    const price21 = (baseGram24 * (21 / 24) + customMarkup21).toFixed(2);
    const price18 = (baseGram24 * (18 / 24) + customMarkup18).toFixed(2);

    // 2. جلب جميع المنتجات من سلة
    const sallaRes = await fetch('https://api.salla.dev/admin/v2/products?per_page=100', {
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      }
    });

    const sallaData = await sallaRes.json();

    if (!sallaRes.ok) {
      return {
        success: false,
        message: 'خطأ من API سلة',
        details: sallaData
      };
    }

    // 3. تحديث أسعار المنتجات المربوطة بالأعيرة
    const updatedProducts = [];
    for (const product of sallaData.data || []) {
      let newPrice = null;
      const name = product.name;

      if (name.includes('24') || name.includes('٢٤')) newPrice = price24;
      else if (name.includes('21') || name.includes('٢١')) newPrice = price21;
      else if (name.includes('18') || name.includes('١٨')) newPrice = price18;

      if (newPrice) {
        await fetch(`https://api.salla.dev/admin/v2/products/${product.id}`, {
          method: 'PUT',
          headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ price: parseFloat(newPrice) })
        });
        updatedProducts.push({ name: product.name, price: newPrice });
      }
    }

    return {
      success: true,
      gold_price_ounce_usd: goldOunceUSD,
      prices_calculated: { عيار_24: price24, عيار_21: price21, عيار_18: price18 },
      updated_products_count: updatedProducts.length,
      updated_products: updatedProducts
    };

  } catch (error) {
    return { success: false, error: error.message };
  }
}
