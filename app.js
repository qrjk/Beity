
(() => {
"use strict";

const client = window.supabaseClient;
const $ = id => document.getElementById(id);
const MONTHS = ["يناير","فبراير","مارس","أبريل","مايو","يونيو","يوليو","أغسطس","سبتمبر","أكتوبر","نوفمبر","ديسمبر"];

let currentUser = null;
let currentProfile = null;

const fmt = n => new Intl.NumberFormat("ar-YE",{maximumFractionDigits:2}).format(Number(n)||0);
const money = n => `${fmt(n)} ر.ي`;
const esc = s => String(s ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const setText = (id,value) => { if($(id)) $(id).textContent=value; };

document.addEventListener("DOMContentLoaded", start);

async function start() {
  if (!client) {
    alert("تعذر الاتصال بـ Supabase. تحقق من ملف supabase.js.");
    return;
  }

  setupAuth();

  const { data: { session } } = await client.auth.getSession();
  const isAuthPage = $("loginForm") || $("registerForm");

  if (isAuthPage) {
    if (session) location.href = "purchases.html";
    return;
  }

  if (!session) {
    location.href = "index.html";
    return;
  }

  currentUser = session.user;

  const { data: profile, error } = await client
    .from("profiles")
    .select("username,role")
    .eq("id", currentUser.id)
    .single();

  if (error) {
    console.error(error);
    alert("تعذر تحميل بيانات المستخدم.");
    return;
  }

  currentProfile = profile;
  setText("navUser", profile.username || currentUser.email);

  addLogoutButton();

  if ($("purchaseSearch")) await setupPurchases();
  if ($("invoiceForm")) setupInvoice();
  if ($("reportYear")) await setupReports();
}

// تسجيل الدخول وإنشاء الحساب
function setupAuth() {
  if ($("loginForm")) {
    $("loginForm").addEventListener("submit", async e => {
      e.preventDefault();

      const email = $("username").value.trim();
      const password = $("password").value;

      setText("authMessage","جارٍ تسجيل الدخول...");

      const { error } = await client.auth.signInWithPassword({
        email,
        password
      });

      if (error) {
        setText("authMessage","تعذر تسجيل الدخول. تأكد من البريد وكلمة المرور.");
        return;
      }

      location.href = "purchases.html";
    });
  }

  if ($("registerForm")) {
    $("registerForm").addEventListener("submit", async e => {
      e.preventDefault();

      const name = $("newUsername").value.trim();
      const email = $("newEmail").value.trim();
      const password = $("newPassword").value;
      const confirm = $("confirmPassword").value;

      if (!name) {
        setText("registerMessage","أدخل اسم المستخدم.");
        return;
      }

      if (password.length < 6) {
        setText("registerMessage","كلمة المرور يجب أن تكون 6 أحرف على الأقل.");
        return;
      }

      if (password !== confirm) {
        setText("registerMessage","كلمتا المرور غير متطابقتين.");
        return;
      }

      setText("registerMessage","جارٍ إنشاء الحساب...");

      const { data, error } = await client.auth.signUp({
        email,
        password,
        options: {
          data: { username: name }
        }
      });

      if (error) {
        setText("registerMessage","تعذر إنشاء الحساب: " + error.message);
        return;
      }

      setText(
        "registerMessage",
        data.session
          ? "تم إنشاء الحساب بنجاح. يمكنك تسجيل الدخول."
          : "تم إنشاء الحساب. تحقق من بريدك الإلكتروني لتأكيده."
      );
    });
  }

  if ($("forgotLink")) {
    $("forgotLink").addEventListener("click", e => {
      e.preventDefault();
      setText("authMessage","استعادة كلمة المرور سنجهزها لاحقًا.");
    });
  }
}

function addLogoutButton() {
  const header = document.querySelector(".topbar");
  if (!header || $("logoutButton")) return;

  const button = document.createElement("button");
  button.id = "logoutButton";
  button.type = "button";
  button.className = "btn outline small-btn";
  button.textContent = "تسجيل الخروج";

  button.addEventListener("click", async () => {
    const { error } = await client.auth.signOut();
    if (error) {
      alert("تعذر تسجيل الخروج.");
      return;
    }
    location.href = "index.html";
  });

  header.appendChild(button);
}

// جلب الفواتير والمنتجات من قاعدة البيانات
async function getInvoices() {
  const { data, error } = await client
    .from("invoices")
    .select("id,purchase_date,store_name,total,created_by,created_at,invoice_items(id,product_name,quantity,unit_price)")
    .order("purchase_date",{ascending:false});

  if (error) {
    console.error(error);
    throw error;
  }

  const ids = [...new Set((data || []).map(x => x.created_by).filter(Boolean))];
  let profiles = {};

  if (ids.length) {
    const { data: users, error: usersError } = await client
      .from("profiles")
      .select("id,username")
      .in("id",ids);

    if (usersError) console.error(usersError);

    (users || []).forEach(u => profiles[u.id] = u.username);
  }

  return (data || []).map(inv => ({
    id: inv.id,
    date: inv.purchase_date,
    store: inv.store_name || "",
    total: Number(inv.total) || 0,
    addedBy: profiles[inv.created_by] || "مستخدم",
    items: (inv.invoice_items || []).map(item => ({
      name: item.product_name,
      quantity: Number(item.quantity),
      price: Number(item.unit_price)
    }))
  }));
}

// صفحة المشتريات
async function setupPurchases() {
  const form = $("purchaseSearch");
  const results = $("purchaseResults");
  const count = $("resultCount");

  let invoices = [];

  function empty() {
    results.className = "empty-state";
    results.innerHTML = '<div class="empty-icon">⌕</div><h3>ابدأ بالبحث عن مشترياتك</h3><p>اكتب اسم منتج أو اختر تاريخًا، ثم اضغط على «بحث» لعرض الفواتير المطابقة.</p>';
  }

  try {
    invoices = await getInvoices();
  } catch {
    count.textContent = "تعذر تحميل المشتريات.";
    return;
  }

  form.addEventListener("submit",e => {
    e.preventDefault();

    const term = $("productSearch").value.trim().toLocaleLowerCase("ar");
    const date = $("dateSearch").value;

    if (!term && !date) {
      empty();
      count.textContent = "أدخل اسم منتج أو اختر تاريخًا.";
      return;
    }

    const found = [];

    invoices.forEach(inv => {
      inv.items.forEach(item => {
        if (
          (!term || item.name.toLocaleLowerCase("ar").includes(term)) &&
          (!date || inv.date === date)
        ) {
          found.push({inv,item});
        }
      });
    });

    count.textContent = `${fmt(found.length)} نتيجة`;

    if (!found.length) {
      results.className = "empty-state";
      results.innerHTML = "<h3>لا توجد نتائج مطابقة</h3><p>جرّب اسمًا آخر أو تاريخًا مختلفًا.</p>";
      return;
    }

    results.className = "";
    results.innerHTML = `
      <div class="table-wrap">
        <table class="result-table">
          <thead>
            <tr>
              <th>المنتج</th>
              <th>الكمية</th>
              <th>سعر الوحدة</th>
              <th>التاريخ</th>
              <th>المحل</th>
              <th>أضيفت بواسطة</th>
            </tr>
          </thead>
          <tbody>
            ${found.map(({inv,item}) => `
              <tr>
                <td>${esc(item.name)}</td>
                <td>${fmt(item.quantity)}</td>
                <td>${money(item.price)}</td>
                <td>${esc(inv.date)}</td>
                <td>${esc(inv.store || "—")}</td>
                <td>${esc(inv.addedBy)}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>`;
  });

  $("resetSearch").addEventListener("click",() => {
    form.reset();
    count.textContent = "";
    empty();
  });
}

// صفحة إضافة فاتورة
function setupInvoice() {
  const form = $("invoiceForm");
  const rows = $("productRows");

  $("purchaseDate").value = new Date().toLocaleDateString("en-CA");

  function update() {
    let total = 0;

    [...rows.querySelectorAll("tr")].forEach(tr => {
      const q = Number(tr.querySelector(".qty").value) || 0;
      const p = Number(tr.querySelector(".price").value) || 0;
      const value = q * p;

      total += value;
      tr.querySelector(".line-total").textContent = money(value);
    });

    setText("invoiceTotal",money(total));
  }

  function addRow() {
    const tr = document.createElement("tr");

    tr.innerHTML = `
      <td><input class="product-name" placeholder="اسم المنتج" required></td>
      <td><input class="qty" type="number" min="0.001" step="any" placeholder="0" required></td>
      <td><input class="price" type="number" min="0" step="any" placeholder="0" required></td>
      <td class="line-total">٠ ر.ي</td>
      <td><button type="button" class="remove-row" aria-label="حذف">×</button></td>`;

    rows.appendChild(tr);

    tr.querySelectorAll("input").forEach(input =>
      input.addEventListener("input",update)
    );

    tr.querySelector(".remove-row").addEventListener("click",() => {
      if (rows.children.length > 1) {
        tr.remove();
        update();
      }
    });
  }

  addRow();

  $("addProductRow").addEventListener("click",addRow);

  form.addEventListener("reset",() => {
    setTimeout(() => {
      rows.innerHTML = "";
      addRow();
      update();
      $("purchaseDate").value = new Date().toLocaleDateString("en-CA");
    },0);
  });

  form.addEventListener("submit",async e => {
    e.preventDefault();

    const button = form.querySelector('button[type="submit"]');
    const items = [...rows.querySelectorAll("tr")].map(tr => ({
      name: tr.querySelector(".product-name").value.trim(),
      quantity: Number(tr.querySelector(".qty").value),
      price: Number(tr.querySelector(".price").value)
    }));

    if (
      !items.length ||
      items.some(x => !x.name || x.quantity <= 0 || x.price < 0)
    ) {
      setText("invoiceMessage","تأكد من إدخال بيانات المنتجات بشكل صحيح.");
      return;
    }

    const total = items.reduce((sum,x) => sum + x.quantity * x.price,0);

    button.disabled = true;
    button.textContent = "جارٍ الحفظ...";

    try {
      const { data: invoice, error: invoiceError } = await client
        .from("invoices")
        .insert({
          purchase_date: $("purchaseDate").value,
          store_name: $("storeName").value.trim(),
          total,
          created_by: currentUser.id
        })
        .select("id")
        .single();

      if (invoiceError) throw invoiceError;

      const itemRows = items.map(x => ({
        invoice_id: invoice.id,
        product_name: x.name,
        quantity: x.quantity,
        unit_price: x.price
      }));

      const { error: itemsError } = await client
        .from("invoice_items")
        .insert(itemRows);

      if (itemsError) {
        console.error(itemsError);
        setText("invoiceMessage","تم حفظ الفاتورة لكن تعذر حفظ المنتجات. تواصل مع المدير لمعالجة الفاتورة.");
        return;
      }

      setText("invoiceMessage","تم حفظ الفاتورة والمنتجات بنجاح.");
      form.reset();

    } catch (error) {
      console.error(error);
      setText("invoiceMessage","تعذر حفظ الفاتورة: " + (error.message || "حدث خطأ."));
    } finally {
      button.disabled = false;
      button.textContent = "حفظ الفاتورة";
    }
  });
}

// صفحة الإحصائيات
async function setupReports() {
  const yearSelect = $("reportYear");
  let invoices = [];

  try {
    invoices = await getInvoices();
  } catch {
    setText("totalSpent","تعذر تحميل البيانات");
    return;
  }

  const currentYear = new Date().getFullYear();
  const dataYears = invoices.map(i => Number(i.date.slice(0,4))).filter(Boolean);
  const years = [...new Set([currentYear,...dataYears,2025,2026,2027])].sort((a,b) => b-a);

  yearSelect.innerHTML = years.map(y =>
    `<option value="${y}">${y}</option>`
  ).join("");

  yearSelect.value = String(currentYear);
  yearSelect.addEventListener("change",render);

  setupPriceComparison(invoices);
  render();

  function render() {
    const year = Number(yearSelect.value);
    const filtered = invoices.filter(i => Number(i.date.slice(0,4)) === year);

    const months = Array.from({length:12},(_,m) => ({
      month:m,total:0,count:0
    }));

    filtered.forEach(inv => {
      const m = Number(inv.date.slice(5,7)) - 1;
      if (m >= 0 && m < 12) {
        months[m].total += inv.total;
        months[m].count++;
      }
    });

    const total = filtered.reduce((s,i) => s + i.total,0);
    const active = months.filter(m => m.count);

    setText("totalSpent",money(total));
    setText("monthlyAverage",money(active.length ? total / active.length : 0));
    setText("invoiceAverage",money(filtered.length ? total / filtered.length : 0));
    setText("invoiceCount",filtered.length
      ? `${fmt(filtered.length)} فاتورة خلال ${year}`
      : "لا توجد فواتير محفوظة في هذه السنة."
    );

    const sorted = active.slice().sort((a,b) => b.total - a.total);

    setText("highestMonth",sorted.length
      ? `${MONTHS[sorted[0].month]} · ${money(sorted[0].total)}`
      : "—"
    );

    setText("lowestMonth",sorted.length
      ? `${MONTHS[sorted[sorted.length-1].month]} · ${money(sorted[sorted.length-1].total)}`
      : "—"
    );

    const chart = $("monthlyChart");

    if (!active.length) {
      chart.className = "bar-chart empty-chart";
      chart.innerHTML = "<p>ستظهر الإحصائيات هنا بعد إضافة الفواتير.</p>";
    } else {
      const max = Math.max(...months.map(m => m.total),1);
      chart.className = "bar-chart";

      chart.innerHTML = months.map(m => `
        <div class="bar-item">
          <span class="bar-value">${m.total ? fmt(m.total) : ""}</span>
          <div class="bar" style="height:${m.total ? Math.max(4,m.total/max*155) : 0}px"></div>
          <span class="bar-label">${MONTHS[m.month]}</span>
        </div>
      `).join("");
    }

    
const purchaseCounts = {};

filtered.forEach(inv => {
  const seen = new Set();

  inv.items.forEach(item => {
    const name = item.name.trim();

    if (name) seen.add(name);
  });

  seen.forEach(name => {
    purchaseCounts[name] = (purchaseCounts[name] || 0) + 1;
  });
});

const top = Object.entries(purchaseCounts)
  .sort((a,b) => b[1] - a[1])
  .slice(0,5);

const box = $("topProducts");

box.innerHTML = top.length
  ? top.map(([name,count]) => `
      <div class="list-item">
        <span>${esc(name)}</span>
        <strong>${fmt(count)} مرات شراء</strong>
      </div>
    `).join("")
  : '<p class="list-empty">لا توجد منتجات مسجلة في هذه السنة.</p>';

  }
}

// مقارنة أسعار المنتجات
function setupPriceComparison(invoices) {
  const select = $("compareProduct");
  const history = $("priceHistory");

  if (!select || !history) return;

  const names = [...new Set(
    invoices.flatMap(i => i.items.map(x => x.name.trim()).filter(Boolean))
  )].sort((a,b) => a.localeCompare(b,"ar"));

  if (!names.length) {
    select.innerHTML = '<option value="">لا توجد منتجات مسجلة بعد</option>';
    history.textContent = "ستظهر مقارنة الأسعار بعد تسجيل المشتريات.";
    return;
  }

  select.innerHTML = '<option value="">اختر المنتج</option>' +
    names.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join("");

  select.addEventListener("change",() => {
    const name = select.value;

    if (!name) {
      history.textContent = "اختر منتجًا لعرض سجل أسعاره.";
      return;
    }

    const records = [];

    invoices.forEach(inv => {
      inv.items.forEach(item => {
        if (item.name.trim() === name) {
          records.push({
            date:inv.date,
            store:inv.store || "—",
            price:item.price
          });
        }
      });
    });

    records.sort((a,b) => a.date.localeCompare(b.date));

    history.innerHTML = `
      <div class="table-wrap">
        <table class="result-table">
          <thead>
            <tr>
              <th>التاريخ</th>
              <th>المحل</th>
              <th>سعر الوحدة</th>
              <th>التغير</th>
            </tr>
          </thead>
          <tbody>
            ${records.map((r,k) => {
              let change = "—";
              let cls = "";

              if (k) {
                const d = r.price - records[k-1].price;

                if (d > 0) {
                  change = `ارتفاع ${money(d)}`;
                  cls = "price-up";
                } else if (d < 0) {
                  change = `انخفاض ${money(-d)}`;
                  cls = "price-down";
                } else {
                  change = "لم يتغير";
                }
              }

              return `
                <tr>
                  <td>${esc(r.date)}</td>
                  <td>${esc(r.store)}</td>
                  <td>${money(r.price)}</td>
                  <td class="${cls}">${change}</td>
                </tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>`;
  });
}

})();
