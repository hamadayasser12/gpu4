/* ==========================================================================
   GPU Trades - Premium SaaS Admin Panel Core Controller Script
   ========================================================================== */

let addImageBase64 = '';
let editImageBase64 = '';

document.addEventListener('DOMContentLoaded', async () => {
  // Admin access is now authenticated from login.html. This page only checks
  // for a verified staff session and redirects visitors who do not have one.
  if (window.GpuApi) {
    await GpuApi.hydrateSession({ requireStaff: true });
  }

  if (isStaffSession()) {
    bootAdminConsole();
    return;
  }

  redirectAdminToLogin();
});

function redirectAdminToLogin() {
  const gate = document.getElementById('admin-auth-gate');
  if (gate) gate.style.display = 'flex';
  setTimeout(() => {
    window.location.href = 'login.html?redirect=admin.html';
  }, 450);
}

// Human-readable Arabic labels for internal (English) role values.
// The underlying value stored in gpu_users/session stays in English for
// permission-matching logic; only the display label is localized.
function roleLabelAr(role) {
  const map = { 'Super Admin': 'مشرف عام', 'Admin': 'مشرف', 'Employee': 'موظف', 'Warehouse': 'مخازن' };
  return map[role] || role;
}

window.adminLogout = function() {
  logAdminActivity(`${(getSession() || {}).name || 'موظف'} سجّل الخروج`);
  const finishLogout = () => {
    clearSession();
    window.location.href = 'login.html';
  };

  if (window.GpuApi) {
    GpuApi.logout().finally(finishLogout);
  } else {
    finishLogout();
  }
};

// Called only once a verified staff session exists
function bootAdminConsole() {
  document.getElementById('admin-auth-gate').style.display = 'none';
  document.getElementById('admin-wrapper').style.display = '';

  // 1. Initialize State
  initializeAdminDatabases();
  syncProfileFromSession();
  syncBackendUsersToLocalCache();

  // 2. Render UI Components
  renderAdminTopbar();
  renderSidebarProfile();

  // 3. Setup Listeners
  bindSidebarToggles();
  bindFormSubmissions();
  bindImageUploads();
  bindReportRangeButtons();
  bindOrdersAndCustomersControls();

  // 4. Initial Routing
  switchTab('dashboard-home'); // Default view

  // Log login activity
  logAdminActivity(`${getSession().name} دخل إلى لوحة التحكم`);
}

// Keeps the editable gpu_profile record (avatar/username extras) in sync
// with the real authenticated account's identity (name/email/role).
function syncProfileFromSession() {
  const session = getSession();
  if (!session) return;

  let profile = JSON.parse(localStorage.getItem('gpu_profile'));
  if (!profile) {
    profile = {
      username: session.email.split('@')[0],
      phone: '',
      avatar: `https://ui-avatars.com/api/?background=2563eb&color=fff&bold=true&name=${encodeURIComponent(session.name)}`
    };
  }
  profile.fullName = session.name;
  profile.email = session.email;
  profile.role = session.role;
  localStorage.setItem('gpu_profile', JSON.stringify(profile));
}

async function syncBackendUsersToLocalCache() {
  if (!window.GpuApi) return;

  try {
    const data = await GpuApi.listUsers();
    (data.users || []).forEach((user) => GpuApi.cacheBackendUser(user));
  } catch (err) {
    if (!err.isNetworkError) {
      console.warn('Could not sync backend users.', err);
    }
  }
}

function bindImageUploads() {
  const addFile = document.getElementById('add-image-file');
  if (addFile) {
    addFile.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (file) {
        const reader = new FileReader();
        reader.onload = (event) => {
          addImageBase64 = event.target.result;
        };
        reader.readAsDataURL(file);
      }
    });
  }

  const editFile = document.getElementById('edit-image-file');
  if (editFile) {
    editFile.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (file) {
        const reader = new FileReader();
        reader.onload = (event) => {
          editImageBase64 = event.target.result;
        };
        reader.readAsDataURL(file);
      }
    });
  }
}

// ==========================================
// Database Init (Production-Clean State)
// ==========================================
function initializeAdminDatabases() {
  // Clear any existing dummy/mock data to start with clean databases
  // ONLY if not already formatted in the current session.
  
  if (!localStorage.getItem('gpu_products')) {
    localStorage.setItem('gpu_products', JSON.stringify([]));
  }

  // Clear mock records completely for clean launch
  if (!localStorage.getItem('gpu_users')) {
    localStorage.setItem('gpu_users', JSON.stringify([]));
  }
  if (!localStorage.getItem('gpu_orders')) {
    localStorage.setItem('gpu_orders', JSON.stringify([]));
  }
  if (!localStorage.getItem('gpu_messages')) {
    localStorage.setItem('gpu_messages', JSON.stringify([]));
  }
  if (!localStorage.getItem('gpu_reviews')) {
    localStorage.setItem('gpu_reviews', JSON.stringify([]));
  }
  if (!localStorage.getItem('gpu_activity_log')) {
    localStorage.setItem('gpu_activity_log', JSON.stringify([]));
  }
  
  // Empty categories database
  if (!localStorage.getItem('gpu_categories')) {
    localStorage.setItem('gpu_categories', JSON.stringify([]));
  }

  // Empty brands database
  if (!localStorage.getItem('gpu_brands')) {
    localStorage.setItem('gpu_brands', JSON.stringify([]));
  }

  // Empty coupons database
  if (!localStorage.getItem('gpu_coupons')) {
    localStorage.setItem('gpu_coupons', JSON.stringify({}));
  }

  // Seed Admin Active settings
  if (!localStorage.getItem('gpu_settings')) {
    const defaultSettings = {
      storeName: "",
      email: "",
      phone: "",
      address: "",
      currency: "EGP",
      language: "ar",
      theme: "light",
      taxRate: 0,
      shippingFee: 0,
      maintenanceMode: false
    };
    localStorage.setItem('gpu_settings', JSON.stringify(defaultSettings));
  }

  // NOTE: gpu_profile is no longer pre-seeded with a fake identity here.
  // It is created/synced from the real authenticated account the moment
  // someone signs in — see syncProfileFromSession().

  if (!localStorage.getItem('gpu_notifications')) {
    localStorage.setItem('gpu_notifications', JSON.stringify([]));
  }

  // Empty special offers/deals
  if (!localStorage.getItem('gpu_offers')) {
    const defaultOffers = {
      flashSaleId: null,
      weeklyDiscountIds: [],
      featuredIds: []
    };
    localStorage.setItem('gpu_offers', JSON.stringify(defaultOffers));
  }
}

// ==========================================
// Sidebar navigation routing & security lock
// ==========================================
window.switchTab = function(tabId, el = null) {
  const profile = JSON.parse(localStorage.getItem('gpu_profile'));
  const activeRole = profile.role || 'Super Admin';
  
  // Check permission restrictions
  if (!hasPermission(activeRole, tabId)) {
    showToast("تم رفض الوصول: صلاحيتك الوظيفية لا تسمح بالدخول لهذا القسم.", "error");
    return;
  }

  // Hide all panels
  document.querySelectorAll('.admin-tab-panel').forEach(panel => {
    panel.style.display = 'none';
  });
  
  // Show target panel
  const targetPanel = document.getElementById(tabId);
  if (targetPanel) targetPanel.style.display = 'block';
  
  // Reset active menu links
  document.querySelectorAll('.sidebar-link').forEach(link => {
    link.classList.remove('active');
  });
  
  // Set active link visually
  if (el) {
    el.classList.add('active');
  } else {
    const matchingLink = document.querySelector(`.sidebar-link[onclick*="${tabId}"]`);
    if (matchingLink) matchingLink.classList.add('active');
  }
  
  // Refresh specific tab contents dynamically
  if (tabId === 'dashboard-home') refreshDashboardViews();
  else if (tabId === 'tab-products') renderProductsList();
  else if (tabId === 'tab-categories') renderCategoriesList();
  else if (tabId === 'tab-brands') renderBrandsList();
  else if (tabId === 'tab-inventory') renderInventoryList();
  else if (tabId === 'tab-orders') renderOrdersList();
  else if (tabId === 'tab-customers') renderCustomersList();
  else if (tabId === 'tab-messages') renderMessagesList();
  else if (tabId === 'tab-reviews') renderReviewsList();
  else if (tabId === 'tab-coupons') renderCouponsList();
  else if (tabId === 'tab-offers') renderOffersList();
  else if (tabId === 'tab-users') renderUsersList();
  else if (tabId === 'tab-reports') renderReportsList();
  else if (tabId === 'tab-settings') renderSettingsView();
  else if (tabId === 'tab-profile') renderProfileView();
  else if (tabId === 'tab-activity-log') renderActivityLog();

  // On Mobile, close sidebar automatically upon routing
  if (window.innerWidth < 992) {
    document.getElementById('admin-sidebar').classList.remove('active');
  }
};

// Role Permission Check Middleware
function hasPermission(role, tabId) {
  if (role === 'Super Admin') return true;
  
  if (role === 'Admin') {
    // Restricted from roles, settings
    return tabId !== 'tab-users' && tabId !== 'tab-settings';
  }
  
  if (role === 'Employee') {
    // Only see dashboard, orders, messages, reviews
    const allowed = ['dashboard-home', 'tab-orders', 'tab-messages', 'tab-reviews', 'tab-profile'];
    return allowed.includes(tabId);
  }
  
  if (role === 'Warehouse') {
    // Only see dashboard, inventory
    const allowed = ['dashboard-home', 'tab-inventory', 'tab-profile'];
    return allowed.includes(tabId);
  }
  
  return false;
}

function bindSidebarToggles() {
  const toggleBtn = document.getElementById('toggle-sidebar-btn');
  const sidebar = document.getElementById('admin-sidebar');
  const contentWrapper = document.getElementById('admin-content-wrapper');
  
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      if (window.innerWidth >= 992) {
        sidebar.classList.toggle('collapsed');
        contentWrapper.classList.toggle('expanded');
      } else {
        sidebar.classList.toggle('active');
      }
    });
  }
}

// ==========================================
// RENDERERS: Topbar, Sidebar profile, stats
// ==========================================
function renderAdminTopbar() {
  const topbar = document.getElementById('admin-topbar-right');
  if (!topbar) return;
  
  const notifs = JSON.parse(localStorage.getItem('gpu_notifications')) || [];
  const unreadCount = notifs.filter(n => !n.read).length;
  const profile = JSON.parse(localStorage.getItem('gpu_profile'));
  
  const unreadBadge = unreadCount > 0 ? `<span class="position-absolute top-0 start-100 translate-middle badge rounded-pill bg-danger" style="font-size: 0.6rem;">${unreadCount}</span>` : '';
  
  const notifsRows = notifs.map(n => {
    const icon = n.type === 'order' ? 'bi-cart-check text-success' : n.type === 'stock' ? 'bi-exclamation-triangle text-danger' : 'bi-envelope text-primary';
    const activeClass = n.read ? '' : 'fw-bold bg-light';
    return `
      <li>
        <a class="dropdown-item notification-item ${activeClass} d-flex align-items-center gap-2 py-2" href="#" onclick="markNotificationRead(${n.id})">
          <i class="bi ${icon} fs-5"></i>
          <div>
            <div class="fs-8 text-dark text-wrap" style="max-width: 230px;">${n.text_en}</div>
            <small class="text-muted font-monospace" style="font-size: 0.65rem;">${n.date}</small>
          </div>
        </a>
      </li>
    `;
  }).join('');

  topbar.innerHTML = `
    <div class="d-flex align-items-center gap-3">
      <!-- Read-only role badge — role is set on the account itself, not self-selectable -->
      <span class="badge bg-primary-subtle text-primary fw-bold font-monospace fs-9 px-3 py-2" title="Your account's assigned role">
        <i class="bi bi-person-badge me-1"></i>${roleLabelAr(profile.role)}
      </span>

      <div class="d-none d-md-flex align-items-center gap-1 bg-light border border-success-subtle rounded-pill px-3 py-1 text-success fs-9 fw-bold font-monospace">
        <span class="d-inline-block bg-success rounded-circle animate-pulse" style="width: 8px; height: 8px;"></span>
        <span>النظام يعمل</span>
      </div>

      <!-- Notifications -->
      <div class="dropdown">
        <button class="btn btn-light position-relative p-2 rounded-circle" type="button" id="notifDropdown" data-bs-toggle="dropdown" aria-expanded="false">
          <i class="bi bi-bell fs-5 text-secondary"></i>
          ${unreadBadge}
        </button>
        <ul class="dropdown-menu dropdown-menu-end notifications-dropdown shadow-lg mt-2" aria-labelledby="notifDropdown" style="width: 300px;">
          <li class="dropdown-header font-monospace border-bottom pb-2 mb-1">تنبيهات النظام</li>
          ${notifsRows || '<li class="text-center py-3 text-muted fs-8">لا توجد إشعارات</li>'}
          <li><hr class="dropdown-divider"></li>
          <li><a class="dropdown-item text-center fs-8 fw-bold text-primary py-2" href="#" onclick="clearAllNotifications()">مسح التنبيهات</a></li>
        </ul>
      </div>
      
      <!-- Account Menu -->
      <div class="dropdown ms-2">
        <button class="btn d-flex align-items-center gap-2 p-1 border-0" type="button" id="adminAccountDropdown" data-bs-toggle="dropdown" aria-expanded="false">
          <img src="${profile.avatar}" class="rounded-circle border border-primary-subtle" style="width: 36px; height: 36px; object-fit: cover;">
          <div class="d-none d-md-block text-start">
            <div class="fs-8 fw-bold text-dark lh-sm">${profile.fullName}</div>
            <small class="text-muted fs-9 font-monospace">${roleLabelAr(profile.role)}</small>
          </div>
        </button>
        <ul class="dropdown-menu dropdown-menu-end shadow-lg mt-2" aria-labelledby="adminAccountDropdown">
          <li><a class="dropdown-item fs-8 py-2" href="#" onclick="switchTab('tab-profile')"><i class="bi bi-person me-2 text-primary"></i>ملفي الشخصي</a></li>
          <li><a class="dropdown-item fs-8 py-2" href="#" onclick="switchTab('tab-settings')"><i class="bi bi-gear me-2 text-primary"></i>الإعدادات</a></li>
          <li><hr class="dropdown-divider"></li>
          <li><a class="dropdown-item fs-8 py-2 text-danger fw-bold" href="#" onclick="adminLogout()"><i class="bi bi-box-arrow-left me-2"></i>تسجيل الخروج</a></li>
        </ul>
      </div>
    </div>
  `;
}

function renderSidebarProfile() {
  const profileContainer = document.getElementById('sidebar-profile-box');
  if (!profileContainer) return;
  const profile = JSON.parse(localStorage.getItem('gpu_profile'));
  profileContainer.innerHTML = `
    <div class="sidebar-logo text-center d-flex flex-column align-items-center py-3 border-0">
      <img src="${profile.avatar}" class="rounded-circle border border-2 border-primary mb-2 shadow" style="width: 55px; height: 55px; object-fit: cover;">
      <h6 class="text-white mb-0 fs-8 fw-bold">${profile.fullName}</h6>
      <span class="badge bg-primary text-white font-monospace fs-9 mt-1 py-1 px-2">${roleLabelAr(profile.role)}</span>
    </div>
  `;
}

// Activity logging helper
function logAdminActivity(action) {
  let log = JSON.parse(localStorage.getItem('gpu_activity_log')) || [];
  const profile = JSON.parse(localStorage.getItem('gpu_profile'));
  const session = getSession();
  log.unshift({
    id: Date.now(),
    action: action,
    user: (profile && profile.fullName) || (session && session.name) || 'Unknown',
    date: new Date().toLocaleString()
  });
  localStorage.setItem('gpu_activity_log', JSON.stringify(log));
}

// ==========================================
// TAB 1: Dashboard Home
// ==========================================
// Helper: best-effort timestamp for an order/user record.
// Prefers the reliable `createdAt` epoch (added for new records) and
// falls back to parsing the legacy human-readable `date` string.
function getRecordTimestamp(record) {
  if (record && typeof record.createdAt === 'number') return record.createdAt;
  if (record && record.date) {
    const parsed = Date.parse(record.date);
    if (!isNaN(parsed)) return parsed;
  }
  return null;
}

function refreshDashboardViews() {
  const products = JSON.parse(localStorage.getItem('gpu_products')) || [];
  const orders = JSON.parse(localStorage.getItem('gpu_orders')) || [];
  const allUsers = JSON.parse(localStorage.getItem('gpu_users')) || [];
  const users = allUsers.filter(u => !ADMIN_ROLES.includes(u.role));

  const nonVoidOrders = orders.filter(o => o.status !== 'Cancelled' && o.status !== 'Refunded');

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

  const isWithin = (order, sinceTs) => {
    const ts = getRecordTimestamp(order);
    return ts !== null && ts >= sinceTs;
  };

  const ordersToday = nonVoidOrders.filter(o => isWithin(o, startOfToday));
  const ordersThisMonth = nonVoidOrders.filter(o => isWithin(o, startOfMonth));

  const revenueTotalEGP = nonVoidOrders.reduce((sum, o) => sum + o.total, 0);
  const revenueTodayEGP = ordersToday.reduce((sum, o) => sum + o.total, 0);
  const revenueMonthEGP = ordersThisMonth.reduce((sum, o) => sum + o.total, 0);

  const pendingOrders = orders.filter(o => o.status === 'Pending').length;
  const newOrdersToday = orders.filter(o => isWithin(o, startOfToday)).length;
  const lowStockProducts = products.filter(p => (p.stock || 0) > 0 && (p.stock || 0) < 5).length;

  // Header date label
  const todayLabel = document.getElementById('dash-today-label');
  if (todayLabel) {
    todayLabel.textContent = 'ملخص الأداء لحظة بلحظة — ' + now.toLocaleDateString('ar-EG', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  }

  // Sales hero cards
  document.getElementById('stat-sales-total').textContent = Math.round(revenueTotalEGP).toLocaleString() + ' EGP';
  document.getElementById('stat-sales-today').textContent = Math.round(revenueTodayEGP).toLocaleString() + ' EGP';
  document.getElementById('stat-sales-month').textContent = Math.round(revenueMonthEGP).toLocaleString() + ' EGP';
  document.getElementById('stat-sales-total-orders-pill').innerHTML = `<i class="bi bi-receipt"></i> ${nonVoidOrders.length} طلب`;
  document.getElementById('stat-sales-today-orders-pill').innerHTML = `<i class="bi bi-receipt"></i> ${ordersToday.length} طلب`;
  document.getElementById('stat-sales-month-orders-pill').innerHTML = `<i class="bi bi-receipt"></i> ${ordersThisMonth.length} طلب`;

  // KPI grid
  document.getElementById('stat-total-products').textContent = products.length;
  document.getElementById('stat-total-orders').textContent = orders.length;
  document.getElementById('stat-new-orders').textContent = newOrdersToday;
  document.getElementById('stat-total-users').textContent = users.length;
  document.getElementById('stat-pending-orders').textContent = pendingOrders;
  document.getElementById('stat-low-stock').textContent = lowStockProducts;

  // Top Selling products simulator (calculates from completed orders)
  const topSellersList = document.getElementById('top-sellers-list');
  if (topSellersList) {
    if (orders.length === 0) {
      topSellersList.innerHTML = `<div class="dash-empty-state"><i class="bi bi-trophy"></i>لا توجد مبيعات مسجلة بعد</div>`;
    } else {
      let salesCount = {};
      orders.forEach(o => {
        o.items.forEach(i => {
          salesCount[i.name_ar || i.name_en] = (salesCount[i.name_ar || i.name_en] || 0) + i.quantity;
        });
      });
      const topItems = Object.entries(salesCount).sort((a,b) => b[1] - a[1]).slice(0, 5);
      const maxQty = topItems.length ? topItems[0][1] : 1;
      topSellersList.innerHTML = topItems.map(([name, qty], idx) => {
        const pct = Math.max(8, Math.round((qty / maxQty) * 100));
        return `
          <div class="dash-rank-row">
            <div class="dash-rank-badge">${idx + 1}</div>
            <div class="flex-grow-1">
              <div class="d-flex justify-content-between align-items-center">
                <span class="fs-8 text-dark fw-semibold text-truncate" style="max-width: 220px;">${name}</span>
                <span class="badge bg-success-subtle text-success fs-9 font-monospace">${qty} قطعة</span>
              </div>
              <div class="dash-rank-bar-track"><div class="dash-rank-bar-fill" style="width:${pct}%;"></div></div>
            </div>
          </div>
        `;
      }).join('');
    }
  }

  // Render recent orders table (max 5 rows)
  const recentOrdersTbody = document.getElementById('recent-orders-tbody');
  if (recentOrdersTbody) {
    if (orders.length === 0) {
      recentOrdersTbody.innerHTML = `<tr><td colspan="5" class="border-0"><div class="dash-empty-state"><i class="bi bi-receipt"></i>لا توجد طلبات مسجلة بعد</div></td></tr>`;
    } else {
      const topOrders = orders.slice(-5).reverse();
      recentOrdersTbody.innerHTML = topOrders.map(order => {
        const name = order.customer ? order.customer.name : 'عميل مباشر';
        const items = order.items.map(i => `${i.name_ar || i.name_en} (x${i.quantity})`).join(', ');
        const badgeColor = order.status === 'Paid' || order.status === 'Delivered' ? 'admin-badge-success' : 'admin-badge-warning';
        return `
          <tr>
            <td class="font-monospace text-primary fw-bold">${order.id}</td>
            <td class="fw-semibold text-dark">${name}</td>
            <td class="text-truncate" style="max-width: 150px;" title="${items}">${items}</td>
            <td class="font-monospace text-success fw-bold">${Math.round(order.total).toLocaleString()} EGP</td>
            <td><span class="admin-badge ${badgeColor}">${order.status}</span></td>
          </tr>
        `;
      }).join('');
    }
  }

  // Render recent users list
  const recentUsersList = document.getElementById('recent-users-list');
  if (recentUsersList) {
    if (users.length === 0) {
      recentUsersList.innerHTML = `<div class="dash-empty-state"><i class="bi bi-people"></i>لا يوجد عملاء مسجلين بعد</div>`;
    } else {
      const topUsers = users.slice(-4).reverse();
      recentUsersList.innerHTML = topUsers.map(user => {
        return `
          <div class="d-flex align-items-center justify-content-between border-bottom pb-2 mb-2">
            <div class="d-flex align-items-center gap-2">
              <div class="rounded-circle bg-light border d-flex align-items-center justify-content-center" style="width: 32px; height: 32px;">
                <i class="bi bi-person text-secondary"></i>
              </div>
              <div>
                <h6 class="mb-0 fs-8 text-dark fw-bold">${user.name}</h6>
                <small class="text-muted fs-9 font-monospace">${user.email}</small>
              </div>
            </div>
            <span class="badge bg-light text-dark fs-9">${user.date}</span>
          </div>
        `;
      }).join('');
    }
  }

  // Draw simulated sales growth SVG chart
  const chartSvg = document.getElementById('sales-chart-svg');
  if (chartSvg) {
    let points = "0,90 80,80 160,82 240,60 320,70 400,30 480,15";
    if (orders.length > 0) {
      const maxVal = Math.max(...orders.map(o => o.total), 1000);
      const scaledY = orders.slice(-6).map((o, idx) => {
        const x = idx * 90 + 30;
        const y = 90 - (o.total / maxVal * 80);
        return `${x},${y}`;
      });
      if (scaledY.length > 0) points = scaledY.join(' ');
    }
    
    chartSvg.innerHTML = `
      <linearGradient id="salesGradient" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="rgba(37,99,235,0.2)"/>
        <stop offset="100%" stop-color="rgba(37,99,235,0.0)"/>
      </linearGradient>
      <grid stroke="#e2e8f0" stroke-width="0.5"/>
      <path d="M 0 90 L ${points} L 500 90 Z" fill="url(#salesGradient)"/>
      <polyline points="${points}" fill="none" stroke="var(--admin-primary)" stroke-width="3" style="filter: drop-shadow(0 2px 4px rgba(37,99,235,0.25));"/>
    `;
  }

  // Draw estimated profit chart (assumes a flat margin over sales, since
  // no per-product cost price is tracked yet)
  const PROFIT_MARGIN = 0.25;
  const profitSvg = document.getElementById('profit-chart-svg');
  if (profitSvg) {
    let profitPoints = "0,95 80,90 160,92 240,80 320,85 400,55 480,45";
    if (orders.length > 0) {
      const recentForProfit = orders.slice(-6);
      const maxProfit = Math.max(...recentForProfit.map(o => o.total * PROFIT_MARGIN), 200);
      const scaledProfit = recentForProfit.map((o, idx) => {
        const x = idx * 90 + 30;
        const profit = o.total * PROFIT_MARGIN;
        const y = 95 - (profit / maxProfit * 80);
        return `${x},${y}`;
      });
      if (scaledProfit.length > 0) profitPoints = scaledProfit.join(' ');
    }

    profitSvg.innerHTML = `
      <linearGradient id="profitGradient" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="rgba(34,197,94,0.22)"/>
        <stop offset="100%" stop-color="rgba(34,197,94,0.0)"/>
      </linearGradient>
      <path d="M 0 95 L ${profitPoints} L 500 95 Z" fill="url(#profitGradient)"/>
      <polyline points="${profitPoints}" fill="none" stroke="var(--admin-success)" stroke-width="3" style="filter: drop-shadow(0 2px 4px rgba(34,197,94,0.25));"/>
    `;
  }

  // Populate the "system log" timeline on the dashboard with the most
  // recent activity log entries.
  const activityTimeline = document.getElementById('activity-timeline');
  if (activityTimeline) {
    const log = JSON.parse(localStorage.getItem('gpu_activity_log')) || [];
    if (log.length === 0) {
      activityTimeline.innerHTML = `<div class="dash-empty-state"><i class="bi bi-clock-history"></i>لا توجد أنشطة مسجلة بعد</div>`;
    } else {
      activityTimeline.innerHTML = log.slice(0, 6).map(l => `
        <li class="timeline-item">
          <h6 class="mb-1 fs-8 fw-bold text-dark">${l.action}</h6>
          <small class="text-muted fs-9 d-block">${l.user}</small>
          <small class="text-muted fs-9 font-monospace">${l.date}</small>
        </li>
      `).join('');
    }
  }
}

// ==========================================
// TAB 2: Product Management (CRUD & Settings)
// ==========================================
function renderProductsList() {
  const tbody = document.getElementById('products-table-body');
  if (!tbody) return;
  const products = JSON.parse(localStorage.getItem('gpu_products')) || [];
  if (products.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" class="text-center py-4 text-muted fs-8">لا توجد منتجات بعد. ابدأ بإضافة أول منتج من زر الإضافة.</td></tr>`;
    return;
  }
  
  tbody.innerHTML = products.map(p => {
    const hidden = p.hidden ? `<span class="badge bg-danger">مخفي</span>` : `<span class="badge bg-success">ظاهر</span>`;
    return `
      <tr>
        <td>
          <div class="bg-light rounded p-1 border d-flex align-items-center justify-content-center" style="width: 50px; height: 50px; overflow: hidden;">
            ${p.image.includes('<svg') || p.image.includes('<img') ? p.image : `<img src="${p.image}" style="width: 100%; height: auto; object-fit: contain;">`}
          </div>
        </td>
        <td class="text-start">
          <div class="fw-bold text-dark text-truncate" style="max-width: 250px;">${p.name_ar || p.name_en}</div>
          <small class="text-muted font-monospace" style="font-size: 0.65rem;">SKU-${p.id.toString().substring(0, 8).toUpperCase()}</small>
        </td>
        <td><small class="badge bg-light text-dark font-monospace">${p.barcode || 'N/A'}</small></td>
        <td><span class="badge bg-light text-dark text-uppercase">${p.category_ar || p.category_en}</span></td>
        <td class="font-monospace text-dark fw-bold">${formatPrice(p.price)}</td>
        <td class="font-monospace text-danger fw-bold">${p.discount ? p.discount + '%' : '-'}</td>
        <td class="font-monospace">${p.stock}</td>
        <td>${hidden}</td>
        <td>
          <div class="d-flex gap-1 justify-content-center">
            <button class="btn btn-sm btn-outline-primary p-1 fs-9" onclick="openEditModal(${p.id})"><i class="bi bi-pencil"></i></button>
            <button class="btn btn-sm btn-outline-warning p-1 fs-9" onclick="toggleProductVisibility(${p.id})"><i class="bi ${p.hidden ? 'bi-eye-slash' : 'bi-eye'}"></i></button>
            <button class="btn btn-sm btn-outline-info p-1 fs-9" onclick="duplicateProduct(${p.id})"><i class="bi bi-copy"></i></button>
            <button class="btn btn-sm btn-outline-danger p-1 border-0" onclick="deleteProduct(${p.id})" style="background: #fee2e2; color: #ef4444;"><i class="bi bi-trash"></i></button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

window.toggleProductVisibility = function(id) {
  let products = JSON.parse(localStorage.getItem('gpu_products')) || [];
  const idx = products.findIndex(p => p.id === id);
  if (idx !== -1) {
    products[idx].hidden = !products[idx].hidden;
    localStorage.setItem('gpu_products', JSON.stringify(products));
    renderProductsList();
    logAdminActivity(`تبديل ظهور المنتج رقم: ${id}`);
    showToast("تم تغيير حالة ظهور المنتج!", "success");
  }
};

window.duplicateProduct = function(id) {
  let products = JSON.parse(localStorage.getItem('gpu_products')) || [];
  const product = products.find(p => p.id === id);
  if (product) {
    let copy = JSON.parse(JSON.stringify(product));
    copy.id = Date.now();
    copy.name_en += " (Copy)";
    copy.name_ar += " (نسخة)";
    copy.stock = 10;
    products.push(copy);
    localStorage.setItem('gpu_products', JSON.stringify(products));
    renderProductsList();
    logAdminActivity(`تم نسخ المنتج رقم: ${id}`);
    showToast("تم إنشاء نسخة من المنتج!", "success");
  }
};

// ==========================================
// TAB 3: Category Management
// ==========================================
function renderCategoriesList() {
  const tbody = document.getElementById('categories-table-body');
  if (!tbody) return;
  const cats = JSON.parse(localStorage.getItem('gpu_categories')) || [];
  if (cats.length === 0) {
    tbody.innerHTML = `<tr><td colspan="3" class="text-center py-4 text-muted fs-8">لا توجد أقسام بعد</td></tr>`;
    return;
  }
  
  tbody.innerHTML = cats.map((cat, idx) => {
    return `
      <tr>
        <td class="font-monospace fw-bold">${idx + 1}</td>
        <td class="fw-semibold text-dark text-start">${cat}</td>
        <td>
          <div class="d-flex gap-1 justify-content-center">
            <button class="btn btn-sm btn-light border p-1" onclick="moveCategory(${idx}, -1)"><i class="bi bi-arrow-up"></i></button>
            <button class="btn btn-sm btn-light border p-1" onclick="moveCategory(${idx}, 1)"><i class="bi bi-arrow-down"></i></button>
            <button class="btn btn-sm btn-outline-danger p-1 border-0" onclick="deleteCategory(${idx})" style="background: #fee2e2; color: #ef4444;"><i class="bi bi-trash"></i></button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

window.moveCategory = function(idx, direction) {
  let cats = JSON.parse(localStorage.getItem('gpu_categories')) || [];
  const target = idx + direction;
  if (target >= 0 && target < cats.length) {
    const temp = cats[idx];
    cats[idx] = cats[target];
    cats[target] = temp;
    localStorage.setItem('gpu_categories', JSON.stringify(cats));
    renderCategoriesList();
  }
};

window.deleteCategory = function(idx) {
  if (confirm("هل تريد حذف هذا القسم؟")) {
    let cats = JSON.parse(localStorage.getItem('gpu_categories')) || [];
    cats.splice(idx, 1);
    localStorage.setItem('gpu_categories', JSON.stringify(cats));
    renderCategoriesList();
    logAdminActivity("تم حذف قسم من الكتالوج");
  }
};

// ==========================================
// TAB 4: Brand Management
// ==========================================
function renderBrandsList() {
  const tbody = document.getElementById('brands-table-body');
  if (!tbody) return;
  const brands = JSON.parse(localStorage.getItem('gpu_brands')) || [];
  if (brands.length === 0) {
    tbody.innerHTML = `<tr><td colspan="3" class="text-center py-4 text-muted fs-8">لا توجد ماركات بعد</td></tr>`;
    return;
  }
  
  tbody.innerHTML = brands.map((brand, idx) => {
    return `
      <tr>
        <td class="font-monospace fw-bold">${idx + 1}</td>
        <td class="fw-semibold text-dark text-start">${brand}</td>
        <td>
          <button class="btn btn-sm btn-outline-danger p-1 border-0" onclick="deleteBrand(${idx})" style="background: #fee2e2; color: #ef4444;"><i class="bi bi-trash"></i></button>
        </td>
      </tr>
    `;
  }).join('');
}

window.deleteBrand = function(idx) {
  if (confirm("هل تريد حذف هذه الماركة؟")) {
    let brands = JSON.parse(localStorage.getItem('gpu_brands')) || [];
    brands.splice(idx, 1);
    localStorage.setItem('gpu_brands', JSON.stringify(brands));
    renderBrandsList();
    logAdminActivity("تم حذف ماركة من الإعدادات");
  }
};

// ==========================================
// TAB 5: Inventory Management
// ==========================================
function renderInventoryList() {
  const tbody = document.getElementById('inventory-table-body');
  if (!tbody) return;
  const products = JSON.parse(localStorage.getItem('gpu_products')) || [];
  if (products.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" class="text-center py-4 text-muted fs-8">لا يوجد مخزون لأن الكتالوج فارغ</td></tr>`;
    return;
  }
  
  tbody.innerHTML = products.map(p => {
    const stock = p.stock || 0;
    let badge = `<span class="admin-badge admin-badge-success">متوفر</span>`;
    if (stock === 0) badge = `<span class="admin-badge admin-badge-danger">نفذت الكمية</span>`;
    else if (stock < 5) badge = `<span class="admin-badge admin-badge-warning">كمية منخفضة</span>`;
    
    return `
      <tr>
        <td>
          <div class="bg-light rounded p-1 border d-flex align-items-center justify-content-center" style="width: 50px; height: 50px; overflow: hidden;">
            ${p.image.includes('<svg') || p.image.includes('<img') ? p.image : `<img src="${p.image}" style="width: 100%; height: auto; object-fit: contain;">`}
          </div>
        </td>
        <td class="text-start">
          <div class="fw-bold text-dark">${p.name_ar || p.name_en}</div>
        </td>
        <td>
          <div class="d-flex align-items-center justify-content-center gap-1">
            <button class="btn btn-xs btn-light border p-1" onclick="adjustStockDirect(${p.id}, -1)"><i class="bi bi-dash"></i></button>
            <input type="number" class="form-control text-center font-monospace px-1 py-0 fs-8 fw-bold" value="${stock}" style="width: 50px;" onchange="updateStockDirect(${p.id}, this.value)">
            <button class="btn btn-xs btn-light border p-1" onclick="adjustStockDirect(${p.id}, 1)"><i class="bi bi-plus"></i></button>
          </div>
        </td>
        <td>${badge}</td>
      </tr>
    `;
  }).join('');
}

window.adjustStockDirect = function(productId, delta) {
  let products = JSON.parse(localStorage.getItem('gpu_products')) || [];
  const idx = products.findIndex(p => p.id === productId);
  if (idx !== -1) {
    const currentStock = products[idx].stock || 0;
    const newStock = Math.max(0, currentStock + delta);
    products[idx].stock = newStock;
    products[idx].availability_en = newStock > 0 ? "In Stock" : "Out of Stock";
    products[idx].availability_ar = newStock > 0 ? "متوفر في المخزن" : "نفذت الكمية";
    localStorage.setItem('gpu_products', JSON.stringify(products));
    renderInventoryList();
    refreshDashboardViews();
    logAdminActivity(`تعديل مباشر لمخزون المنتج رقم: ${productId}`);
  }
};

window.updateStockDirect = function(productId, val) {
  let products = JSON.parse(localStorage.getItem('gpu_products')) || [];
  const idx = products.findIndex(p => p.id === productId);
  if (idx !== -1) {
    const newStock = Math.max(0, parseInt(val) || 0);
    products[idx].stock = newStock;
    products[idx].availability_en = newStock > 0 ? "In Stock" : "Out of Stock";
    products[idx].availability_ar = newStock > 0 ? "متوفر في المخزن" : "نفذت الكمية";
    localStorage.setItem('gpu_products', JSON.stringify(products));
    renderInventoryList();
    refreshDashboardViews();
  }
};

// ==========================================
// TAB 6: Order Management
// ==========================================
const ORDERS_PAGE_SIZE = 8;
let ordersCurrentPage = 1;
let customersCurrentPage = 1;

// Wires up search/filter/sort controls for the Orders and Customers tables.
function bindOrdersAndCustomersControls() {
  const ordersSearch = document.getElementById('orders-search-input');
  const ordersStatus = document.getElementById('orders-status-filter');
  const ordersSort = document.getElementById('orders-sort-select');
  if (ordersSearch) ordersSearch.addEventListener('input', () => { ordersCurrentPage = 1; renderOrdersList(); });
  if (ordersStatus) ordersStatus.addEventListener('change', () => { ordersCurrentPage = 1; renderOrdersList(); });
  if (ordersSort) ordersSort.addEventListener('change', () => { ordersCurrentPage = 1; renderOrdersList(); });

  const customersSearch = document.getElementById('customers-search-input');
  const customersStatus = document.getElementById('customers-status-filter');
  const customersSort = document.getElementById('customers-sort-select');
  if (customersSearch) customersSearch.addEventListener('input', () => { customersCurrentPage = 1; renderCustomersList(); });
  if (customersStatus) customersStatus.addEventListener('change', () => { customersCurrentPage = 1; renderCustomersList(); });
  if (customersSort) customersSort.addEventListener('change', () => { customersCurrentPage = 1; renderCustomersList(); });
}

function renderPaginationControls(containerId, totalItems, pageSize, currentPage, onPageChange) {
  const container = document.getElementById(containerId);
  if (!container) return;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (totalPages <= 1) { container.innerHTML = ''; return; }

  let html = '';
  html += `<li class="page-item ${currentPage === 1 ? 'disabled' : ''}"><button class="page-link" data-page="${currentPage - 1}">السابق</button></li>`;
  for (let i = 1; i <= totalPages; i++) {
    html += `<li class="page-item ${i === currentPage ? 'active' : ''}"><button class="page-link" data-page="${i}">${i}</button></li>`;
  }
  html += `<li class="page-item ${currentPage === totalPages ? 'disabled' : ''}"><button class="page-link" data-page="${currentPage + 1}">التالي</button></li>`;
  container.innerHTML = html;

  container.querySelectorAll('.page-link').forEach(btn => {
    btn.addEventListener('click', () => {
      const page = parseInt(btn.getAttribute('data-page'));
      if (page >= 1 && page <= totalPages) onPageChange(page);
    });
  });
}

function renderOrdersList() {
  const tbody = document.getElementById('orders-table-body');
  if (!tbody) return;
  let orders = JSON.parse(localStorage.getItem('gpu_orders')) || [];

  // Search
  const searchInput = document.getElementById('orders-search-input');
  const searchTerm = searchInput ? searchInput.value.trim().toLowerCase() : '';
  if (searchTerm) {
    orders = orders.filter(o => {
      const haystack = [o.id, o.customer && o.customer.name, o.customer && o.customer.phone, o.customer && o.customer.email]
        .filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(searchTerm);
    });
  }

  // Filter by status
  const statusFilter = document.getElementById('orders-status-filter');
  if (statusFilter && statusFilter.value) {
    orders = orders.filter(o => o.status === statusFilter.value);
  }

  // Sort
  const sortSelect = document.getElementById('orders-sort-select');
  const sortVal = sortSelect ? sortSelect.value : 'date-desc';
  orders.sort((a, b) => {
    if (sortVal === 'date-asc') return (getRecordTimestamp(a) || 0) - (getRecordTimestamp(b) || 0);
    if (sortVal === 'total-desc') return b.total - a.total;
    if (sortVal === 'total-asc') return a.total - b.total;
    return (getRecordTimestamp(b) || 0) - (getRecordTimestamp(a) || 0); // date-desc default
  });

  if (orders.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="text-center py-4 text-muted fs-8">لا توجد طلبات مطابقة</td></tr>`;
    const paginationEl = document.getElementById('orders-pagination');
    if (paginationEl) paginationEl.innerHTML = '';
    return;
  }

  const totalPages = Math.max(1, Math.ceil(orders.length / ORDERS_PAGE_SIZE));
  if (ordersCurrentPage > totalPages) ordersCurrentPage = totalPages;
  const pageOrders = orders.slice((ordersCurrentPage - 1) * ORDERS_PAGE_SIZE, ordersCurrentPage * ORDERS_PAGE_SIZE);

  renderPaginationControls('orders-pagination', orders.length, ORDERS_PAGE_SIZE, ordersCurrentPage, (page) => {
    ordersCurrentPage = page;
    renderOrdersList();
  });

  tbody.innerHTML = pageOrders.map(order => {
    const customer = order.customer ? `
      <div class="text-start">
        <div class="fw-bold text-dark lh-sm">${order.customer.name}</div>
        <small class="text-muted font-monospace d-block" style="font-size: 0.65rem;">${order.customer.phone}</small>
        <span class="text-muted d-block text-truncate" style="max-width: 150px; font-size: 0.65rem;" title="${order.customer.address}"><i class="bi bi-geo-alt"></i> ${order.customer.address}</span>
      </div>
    ` : '<span class="text-muted">عميل مباشر</span>';
    
    const items = order.items.map(i => `${i.name_ar || i.name_en} (x${i.quantity})`).join(', ');
    const statusLabels = { 'Pending': 'قيد الانتظار', 'Confirmed': 'مؤكد', 'Preparing': 'جاري التجهيز', 'Shipping': 'قيد الشحن', 'Delivered': 'تم التسليم', 'Cancelled': 'ملغي', 'Refunded': 'مسترجع' };
    const statusOpts = Object.keys(statusLabels).map(opt => {
      const selected = order.status === opt ? 'selected' : '';
      return `<option value="${opt}" ${selected}>${statusLabels[opt]}</option>`;
    }).join('');

    return `
      <tr>
        <td class="font-monospace text-primary fw-bold">${order.id}</td>
        <td>${customer}</td>
        <td class="text-start text-truncate" style="max-width: 180px;" title="${items}">${items}</td>
        <td class="font-monospace text-dark fw-bold">${Math.round(order.total).toLocaleString()} EGP</td>
        <td class="text-muted" style="font-size: 0.7rem;">${order.date}</td>
        <td>
          <select class="form-select form-select-sm fs-9 fw-semibold py-1 px-2 border" style="width: 120px;" onchange="updateOrderStatus('${order.id}', this.value)">
            ${statusOpts}
          </select>
        </td>
        <td>
          <button class="btn btn-sm btn-outline-danger p-1 border-0" onclick="deleteOrder('${order.id}')" style="background: #fee2e2; color: #ef4444;"><i class="bi bi-trash"></i></button>
        </td>
      </tr>
    `;
  }).join('');
}

// Opens the "Edit Product" modal and fills it with the product's current data.
// Fixes the previously non-functional edit (pencil) button in the products table.
window.openEditModal = function(id) {
  const products = JSON.parse(localStorage.getItem('gpu_products')) || [];
  const product = products.find(p => p.id === id);
  if (!product) {
    showToast('تعذر العثور على بيانات هذا المنتج', 'error');
    return;
  }

  // Reset any previously staged image upload so it doesn't leak into this product
  editImageBase64 = '';
  const editImageFileInput = document.getElementById('edit-image-file');
  if (editImageFileInput) editImageFileInput.value = '';

  document.getElementById('edit-product-id').value = product.id;
  document.getElementById('edit-name-en').value = product.name_en || '';
  document.getElementById('edit-name-ar').value = product.name_ar || '';
  document.getElementById('edit-cat-en').value = product.category_en || product.category || '';
  document.getElementById('edit-brand').value = product.brand || '';
  document.getElementById('edit-price').value = product.price || 0;
  document.getElementById('edit-discount').value = product.discount || 0;
  document.getElementById('edit-stock').value = product.stock || 0;
  document.getElementById('edit-image-url').value = '';
  document.getElementById('edit-warranty-en').value = product.warranty_en || '';
  document.getElementById('edit-warranty-ar').value = product.warranty_ar || '';
  document.getElementById('edit-desc-en').value = product.description_en || '';
  document.getElementById('edit-desc-ar').value = product.description_ar || '';
  document.getElementById('edit-specs-json').value = JSON.stringify(product.specs_en || {}, null, 2);

  const modalEl = document.getElementById('editProductModal');
  const modal = bootstrap.Modal.getInstance(modalEl) || new bootstrap.Modal(modalEl);
  modal.show();
};

window.updateOrderStatus = function(orderId, newStatus) {
  let orders = JSON.parse(localStorage.getItem('gpu_orders')) || [];
  const idx = orders.findIndex(o => o.id === orderId);
  if (idx !== -1) {
    orders[idx].status = newStatus;
    localStorage.setItem('gpu_orders', JSON.stringify(orders));
    logAdminActivity(`تم تغيير حالة الطلب ${orderId} إلى: ${newStatus}`);
    showToast(`تم تحديث حالة الطلب إلى ${newStatus}`, "success");
    refreshDashboardViews();
  }
};

window.deleteOrder = function(orderId) {
  if (confirm("هل تريد حذف سجل هذا الطلب نهائيًا؟")) {
    let orders = JSON.parse(localStorage.getItem('gpu_orders')) || [];
    orders = orders.filter(o => o.id !== orderId);
    localStorage.setItem('gpu_orders', JSON.stringify(orders));
    renderOrdersList();
    refreshDashboardViews();
  }
};

// ==========================================
// TAB 7: Customer Management
// ==========================================
function renderCustomersList() {
  const tbody = document.getElementById('customers-table-body');
  if (!tbody) return;
  const allUsers = JSON.parse(localStorage.getItem('gpu_users')) || [];
  let users = allUsers.filter(u => !ADMIN_ROLES.includes(u.role));
  const orders = JSON.parse(localStorage.getItem('gpu_orders')) || [];

  // Precompute order stats per user once
  const statsByEmail = {};
  users.forEach(u => {
    const userOrders = orders.filter(o => o.customer && o.customer.email === u.email);
    statsByEmail[u.email] = {
      orderCount: userOrders.length,
      totalSpend: userOrders.reduce((sum, o) => sum + o.total, 0)
    };
  });

  // Search
  const searchInput = document.getElementById('customers-search-input');
  const searchTerm = searchInput ? searchInput.value.trim().toLowerCase() : '';
  if (searchTerm) {
    users = users.filter(u => {
      const haystack = [u.name, u.email, u.phone].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(searchTerm);
    });
  }

  // Filter by account status
  const statusFilter = document.getElementById('customers-status-filter');
  if (statusFilter && statusFilter.value) {
    const wantActive = statusFilter.value === 'active';
    users = users.filter(u => (u.active !== false) === wantActive);
  }

  // Sort
  const sortSelect = document.getElementById('customers-sort-select');
  const sortVal = sortSelect ? sortSelect.value : 'date-desc';
  users.sort((a, b) => {
    if (sortVal === 'date-asc') return (getRecordTimestamp(a) || 0) - (getRecordTimestamp(b) || 0);
    if (sortVal === 'spend-desc') return statsByEmail[b.email].totalSpend - statsByEmail[a.email].totalSpend;
    if (sortVal === 'orders-desc') return statsByEmail[b.email].orderCount - statsByEmail[a.email].orderCount;
    return (getRecordTimestamp(b) || 0) - (getRecordTimestamp(a) || 0); // date-desc default
  });

  if (users.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="text-center py-4 text-muted fs-8">لا يوجد عملاء مطابقون</td></tr>`;
    const paginationEl = document.getElementById('customers-pagination');
    if (paginationEl) paginationEl.innerHTML = '';
    return;
  }

  const totalPages = Math.max(1, Math.ceil(users.length / ORDERS_PAGE_SIZE));
  if (customersCurrentPage > totalPages) customersCurrentPage = totalPages;
  const pageUsers = users.slice((customersCurrentPage - 1) * ORDERS_PAGE_SIZE, customersCurrentPage * ORDERS_PAGE_SIZE);

  renderPaginationControls('customers-pagination', users.length, ORDERS_PAGE_SIZE, customersCurrentPage, (page) => {
    customersCurrentPage = page;
    renderCustomersList();
  });

  tbody.innerHTML = pageUsers.map(user => {
    const orderCount = statsByEmail[user.email].orderCount;
    const totalSpend = statsByEmail[user.email].totalSpend;
    
    const activeStatus = user.active !== false;
    const statusBadge = activeStatus ? `<span class="admin-badge admin-badge-success">نشط</span>` : `<span class="admin-badge admin-badge-danger">موقوف</span>`;
    
    return `
      <tr>
        <td>
          <div class="rounded-circle bg-light border d-flex align-items-center justify-content-center font-bold text-primary" style="width: 36px; height: 36px;">
            ${user.name.charAt(0).toUpperCase()}
          </div>
        </td>
        <td class="fw-bold text-dark">${user.name}</td>
        <td class="text-start text-muted">${user.email}</td>
        <td class="font-monospace text-dark">${user.phone || '-'}</td>
        <td class="text-muted" style="font-size: 0.7rem;">${user.date}</td>
        <td class="font-monospace fw-bold">${orderCount}</td>
        <td class="font-monospace text-success fw-bold">${Math.round(totalSpend).toLocaleString()} EGP</td>
        <td>${statusBadge}</td>
        <td>
          <div class="d-flex gap-1 justify-content-center">
            <button class="btn btn-sm btn-outline-primary fs-9 py-0 px-2" onclick="viewCustomerDetail('${user.email}')"><i class="bi bi-eye"></i> عرض</button>
            <button class="btn btn-sm btn-outline-warning fs-9 py-0 px-2" onclick="toggleUserStatus('${user.email}')">${activeStatus ? 'إيقاف' : 'تفعيل'}</button>
            <button class="btn btn-sm btn-outline-danger p-1 border-0" onclick="deleteUser('${user.email}')" style="background: #fee2e2; color: #ef4444;"><i class="bi bi-trash"></i></button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

window.viewCustomerDetail = function(email) {
  const allUsers = JSON.parse(localStorage.getItem('gpu_users')) || [];
  const user = allUsers.find(u => u.email === email);
  if (!user) return;

  const orders = JSON.parse(localStorage.getItem('gpu_orders')) || [];
  const userOrders = orders.filter(o => o.customer && o.customer.email === email)
    .sort((a, b) => (getRecordTimestamp(b) || 0) - (getRecordTimestamp(a) || 0));

  const statusLabels = { 'Pending': 'قيد الانتظار', 'Confirmed': 'مؤكد', 'Preparing': 'جاري التجهيز', 'Shipping': 'قيد الشحن', 'Delivered': 'تم التسليم', 'Cancelled': 'ملغي', 'Refunded': 'مسترجع' };
  const totalSpend = userOrders.filter(o => o.status !== 'Cancelled' && o.status !== 'Refunded').reduce((sum, o) => sum + o.total, 0);
  const activeStatus = user.active !== false;

  document.getElementById('customer-detail-name').textContent = user.name;
  document.getElementById('customer-detail-email').textContent = user.email;
  document.getElementById('customer-detail-phone').textContent = user.phone || '—';
  document.getElementById('customer-detail-address').textContent = user.address || (userOrders[0] && userOrders[0].customer ? userOrders[0].customer.address : '—');
  document.getElementById('customer-detail-since').textContent = user.date || '—';
  document.getElementById('customer-detail-status').innerHTML = activeStatus ? `<span class="admin-badge admin-badge-success">نشط</span>` : `<span class="admin-badge admin-badge-danger">موقوف</span>`;
  document.getElementById('customer-detail-order-count').textContent = userOrders.length;
  document.getElementById('customer-detail-total-spend').textContent = `${Math.round(totalSpend).toLocaleString()} ج.م`;

  const ordersBody = document.getElementById('customer-detail-orders-body');
  if (userOrders.length === 0) {
    ordersBody.innerHTML = `<tr><td colspan="5" class="text-center py-3 text-muted fs-8">لا يوجد طلبات لهذا العميل بعد</td></tr>`;
  } else {
    ordersBody.innerHTML = userOrders.map(order => {
      const items = order.items.map(i => `${i.name_ar || i.name_en} (x${i.quantity})`).join(', ');
      return `
        <tr>
          <td class="font-monospace text-primary fw-bold">${order.id}</td>
          <td class="text-start text-truncate" style="max-width: 220px;" title="${items}">${items}</td>
          <td class="font-monospace fw-bold">${Math.round(order.total).toLocaleString()} ج.م</td>
          <td class="text-muted" style="font-size: 0.7rem;">${order.date}</td>
          <td><span class="admin-badge admin-badge-info">${statusLabels[order.status] || order.status}</span></td>
        </tr>
      `;
    }).join('');
  }

  const modal = new bootstrap.Modal(document.getElementById('customerDetailModal'));
  modal.show();
};

window.toggleUserStatus = function(email) {
  let users = JSON.parse(localStorage.getItem('gpu_users')) || [];
  const idx = users.findIndex(u => u.email === email);
  if (idx !== -1) {
    users[idx].active = users[idx].active === false;
    localStorage.setItem('gpu_users', JSON.stringify(users));
    renderCustomersList();
    logAdminActivity(`تم تغيير حالة العميل: ${email}`);
    showToast("تم تغيير حالة العميل!", "success");
  }
};

window.deleteUser = function(email) {
  if (confirm("هل أنت متأكد من حذف حساب هذا العميل نهائيًا؟")) {
    let users = JSON.parse(localStorage.getItem('gpu_users')) || [];
    users = users.filter(u => u.email !== email);
    localStorage.setItem('gpu_users', JSON.stringify(users));
    renderCustomersList();
    refreshDashboardViews();
  }
};

// ==========================================
// TAB 8: Contact Messages
// ==========================================
function renderMessagesList() {
  const tbody = document.getElementById('messages-table-body');
  if (!tbody) return;
  const messages = JSON.parse(localStorage.getItem('gpu_messages')) || [];
  
  if (messages.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="text-center py-4 text-muted fs-8">لا توجد رسائل واردة</td></tr>`;
    return;
  }
  
  tbody.innerHTML = messages.map(msg => {
    const activeClass = msg.read ? '' : 'fw-bold text-dark';
    const statusBadge = msg.read ? `<span class="admin-badge bg-light text-dark">تمت القراءة</span>` : `<span class="admin-badge admin-badge-primary">جديدة</span>`;
    
    return `
      <tr class="${activeClass}">
        <td><i class="bi ${msg.read ? 'bi-envelope-open text-muted' : 'bi-envelope-fill text-primary'}"></i></td>
        <td>${msg.name}</td>
        <td class="text-start">${msg.email}</td>
        <td class="text-start text-truncate" style="max-width: 200px;" title="${msg.message}">${msg.subject}</td>
        <td style="font-size: 0.7rem;" class="text-muted">${msg.date}</td>
        <td>${statusBadge}</td>
        <td>
          <div class="d-flex gap-1 justify-content-center">
            <button class="btn btn-sm btn-outline-primary fs-9 py-1 px-2" onclick="openMessageDetail('${msg.id}')">عرض</button>
            <button class="btn btn-sm btn-outline-danger p-1 border-0" onclick="deleteMessage('${msg.id}')" style="background: #fee2e2; color: #ef4444;"><i class="bi bi-trash"></i></button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

window.openMessageDetail = function(msgId) {
  let messages = JSON.parse(localStorage.getItem('gpu_messages')) || [];
  const idx = messages.findIndex(m => m.id === msgId);
  if (idx !== -1) {
    messages[idx].read = true;
    localStorage.setItem('gpu_messages', JSON.stringify(messages));
    
    const msg = messages[idx];
    document.getElementById('msg-detail-sender').textContent = `${msg.name} (${msg.email}) | ${msg.phone}`;
    document.getElementById('msg-detail-subject').textContent = msg.subject;
    document.getElementById('msg-detail-body').textContent = msg.message;
    document.getElementById('msg-reply-subject').value = `رد: ${msg.subject}`;
    document.getElementById('msg-reply-id').value = msg.id;
    
    const modal = new bootstrap.Modal(document.getElementById('messageDetailModal'));
    modal.show();
    
    renderMessagesList();
    renderAdminTopbar();
  }
};

window.sendSimulatedReply = function() {
  const replyBody = document.getElementById('msg-reply-body').value.trim();
  if (!replyBody) {
    showToast("لا يمكن إرسال رد فارغ!", "error");
    return;
  }
  showToast("تم إرسال الرد إلى العميل بنجاح!", "success");
  bootstrap.Modal.getInstance(document.getElementById('messageDetailModal')).hide();
  document.getElementById('msg-reply-body').value = '';
  logAdminActivity("تم إرسال رد على استفسار دعم");
};

window.deleteMessage = function(msgId) {
  if (confirm("هل تريد حذف هذه الرسالة نهائيًا؟")) {
    let messages = JSON.parse(localStorage.getItem('gpu_messages')) || [];
    messages = messages.filter(m => m.id !== msgId);
    localStorage.setItem('gpu_messages', JSON.stringify(messages));
    renderMessagesList();
  }
};

// ==========================================
// TAB 9: Reviews Management
// ==========================================
function renderReviewsList() {
  const tbody = document.getElementById('reviews-table-body');
  if (!tbody) return;
  const reviews = JSON.parse(localStorage.getItem('gpu_reviews')) || [];
  
  if (reviews.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="text-center py-4 text-muted fs-8">لا توجد تقييمات</td></tr>`;
    return;
  }
  
  tbody.innerHTML = reviews.map(rev => {
    let badge = `<span class="admin-badge admin-badge-warning">قيد المراجعة</span>`;
    if (rev.status === 'Approved') badge = `<span class="admin-badge admin-badge-success">معتمد</span>`;
    else if (rev.status === 'Rejected') badge = `<span class="admin-badge admin-badge-danger">مرفوض</span>`;
    
    let stars = '';
    for (let i = 1; i <= 5; i++) {
      stars += `<i class="bi bi-star${i <= rev.rating ? '-fill text-warning' : ''}" style="font-size: 0.7rem;"></i>`;
    }
    
    return `
      <tr>
        <td class="fw-semibold text-dark">${rev.customerName}</td>
        <td><small class="badge bg-light text-dark">${rev.productName}</small></td>
        <td>${stars}</td>
        <td class="text-start text-truncate" style="max-width: 250px;" title="${rev.reviewText}">${rev.reviewText}</td>
        <td>${badge}</td>
        <td>
          <div class="d-flex gap-1 justify-content-center">
            ${rev.status !== 'Approved' ? `<button class="btn btn-sm btn-outline-success fs-9 py-0 px-2" onclick="approveReview(${rev.id})">قبول</button>` : ''}
            ${rev.status !== 'Rejected' ? `<button class="btn btn-sm btn-outline-warning fs-9 py-0 px-2" onclick="rejectReview(${rev.id})">رفض</button>` : ''}
            <button class="btn btn-sm btn-outline-danger p-1 border-0" onclick="deleteReview(${rev.id})" style="background: #fee2e2; color: #ef4444;"><i class="bi bi-trash"></i></button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

window.approveReview = function(id) {
  let reviews = JSON.parse(localStorage.getItem('gpu_reviews')) || [];
  const idx = reviews.findIndex(r => r.id === id);
  if (idx !== -1) {
    reviews[idx].status = 'Approved';
    localStorage.setItem('gpu_reviews', JSON.stringify(reviews));
    renderReviewsList();
    showToast("تم قبول التقييم ونشره في صفحة المنتج!", "success");
    logAdminActivity(`تم قبول تقييم للمنتج رقم: ${reviews[idx].productId}`);
  }
};

window.rejectReview = function(id) {
  let reviews = JSON.parse(localStorage.getItem('gpu_reviews')) || [];
  const idx = reviews.findIndex(r => r.id === id);
  if (idx !== -1) {
    reviews[idx].status = 'Rejected';
    localStorage.setItem('gpu_reviews', JSON.stringify(reviews));
    renderReviewsList();
    showToast("تم رفض التقييم!", "info");
  }
};

window.deleteReview = function(id) {
  if (confirm("هل تريد حذف هذا التقييم نهائيًا؟")) {
    let reviews = JSON.parse(localStorage.getItem('gpu_reviews')) || [];
    reviews = reviews.filter(r => r.id !== id);
    localStorage.setItem('gpu_reviews', JSON.stringify(reviews));
    renderReviewsList();
  }
};

// ==========================================
// TAB 10: Coupon Manager
// ==========================================
function renderCouponsList() {
  const tbody = document.getElementById('coupons-table-body');
  if (!tbody) return;
  const coupons = JSON.parse(localStorage.getItem('gpu_coupons')) || {};
  if (Object.keys(coupons).length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="text-center py-4 text-muted fs-8">لا توجد أكواد خصم بعد</td></tr>`;
    return;
  }
  
  tbody.innerHTML = Object.entries(coupons).map(([code, config]) => {
    return `
      <tr>
        <td class="font-monospace fw-bold text-primary">${code}</td>
        <td class="font-monospace">${config.discount}%</td>
        <td class="font-monospace text-muted">${config.expiry}</td>
        <td class="font-monospace">${config.minOrder} EGP</td>
        <td class="font-monospace">${config.usageCount} / ${config.usageLimit}</td>
        <td>
          <button class="btn btn-sm btn-outline-danger p-1 border-0" onclick="deleteCoupon('${code}')" style="background: #fee2e2; color: #ef4444;"><i class="bi bi-trash"></i></button>
        </td>
      </tr>
    `;
  }).join('');
}

window.deleteCoupon = function(code) {
  if (confirm("هل أنت متأكد من حذف كود الخصم " + code + "؟")) {
    let coupons = JSON.parse(localStorage.getItem('gpu_coupons')) || {};
    delete coupons[code];
    localStorage.setItem('gpu_coupons', JSON.stringify(coupons));
    renderCouponsList();
    logAdminActivity(`تم حذف كود الخصم: ${code}`);
    showToast("تم حذف كود الخصم!", "success");
  }
};

// ==========================================
// TAB 11: Offers & Promotions
// ==========================================
function renderOffersList() {
  const tbody = document.getElementById('offers-table-body');
  if (!tbody) return;
  
  const offers = JSON.parse(localStorage.getItem('gpu_offers')) || {};
  offers.weeklyDiscountIds = offers.weeklyDiscountIds || [];
  offers.featuredIds = offers.featuredIds || [];
  const products = JSON.parse(localStorage.getItem('gpu_products')) || [];
  if (products.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="text-center py-4 text-muted fs-8">لا توجد منتجات لإضافتها إلى العروض بعد</td></tr>`;
    return;
  }
  
  tbody.innerHTML = products.map(p => {
    const isFlash = offers.flashSaleId === p.id ? 'checked' : '';
    const isWeekly = offers.weeklyDiscountIds.includes(p.id) ? 'checked' : '';
    const isFeatured = offers.featuredIds.includes(p.id) ? 'checked' : '';
    
    return `
      <tr>
        <td>
          <div class="bg-light rounded p-1 border d-flex align-items-center justify-content-center" style="width: 50px; height: 50px; overflow: hidden;">
            ${p.image.includes('<svg') || p.image.includes('<img') ? p.image : `<img src="${p.image}" style="width: 100%; height: auto; object-fit: contain;">`}
          </div>
        </td>
        <td class="text-start fw-semibold text-dark">${p.name_ar || p.name_en}</td>
        <td>
          <input type="radio" name="flashSaleRadio" onclick="setFlashSalePromo(${p.id})" ${isFlash}>
        </td>
        <td>
          <input type="checkbox" onclick="toggleWeeklyPromo(${p.id}, this.checked)" ${isWeekly}>
        </td>
        <td>
          <input type="checkbox" onclick="toggleFeaturedPromo(${p.id}, this.checked)" ${isFeatured}>
        </td>
      </tr>
    `;
  }).join('');
}

window.setFlashSalePromo = function(id) {
  let offers = JSON.parse(localStorage.getItem('gpu_offers')) || {};
  offers.flashSaleId = id;
  localStorage.setItem('gpu_offers', JSON.stringify(offers));
  logAdminActivity(`تم تعيين عرض سريع للمنتج رقم: ${id}`);
  showToast("تم تعيين منتج العرض السريع!", "success");
};

window.toggleWeeklyPromo = function(id, check) {
  let offers = JSON.parse(localStorage.getItem('gpu_offers')) || {};
  offers.weeklyDiscountIds = offers.weeklyDiscountIds || [];
  if (check) {
    if (!offers.weeklyDiscountIds.includes(id)) offers.weeklyDiscountIds.push(id);
  } else {
    offers.weeklyDiscountIds = offers.weeklyDiscountIds.filter(x => x !== id);
  }
  localStorage.setItem('gpu_offers', JSON.stringify(offers));
  renderOffersList();
};

window.toggleFeaturedPromo = function(id, check) {
  let offers = JSON.parse(localStorage.getItem('gpu_offers')) || {};
  offers.featuredIds = offers.featuredIds || [];
  if (check) {
    if (!offers.featuredIds.includes(id)) offers.featuredIds.push(id);
  } else {
    offers.featuredIds = offers.featuredIds.filter(x => x !== id);
  }
  localStorage.setItem('gpu_offers', JSON.stringify(offers));
  renderOffersList();
};

// ==========================================
// TAB 12: User Roles / Permissions
// ==========================================
function renderUsersList() {
  const tbody = document.getElementById('users-table-body');
  if (!tbody) return;

  const users = JSON.parse(localStorage.getItem('gpu_users')) || [];
  const staff = users.filter(u => ADMIN_ROLES.includes(u.role));
  const session = getSession();
  const superAdminCount = staff.filter(u => u.role === 'Super Admin').length;

  if (staff.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" class="text-center py-3 text-muted fs-8">لا توجد حسابات موظفين</td></tr>`;
    return;
  }

  tbody.innerHTML = staff.map((a) => {
    const isSelf = session && a.email === session.email;
    const isLastSuperAdmin = a.role === 'Super Admin' && superAdminCount <= 1;
    const disableDelete = isSelf || isLastSuperAdmin;
    const deleteTitle = isSelf ? "لا يمكنك حذف حسابك الخاص" : isLastSuperAdmin ? "يجب وجود مشرف عام واحد على الأقل" : "إلغاء صلاحية الموظف";

    return `
      <tr>
        <td class="fw-bold text-dark">${a.name}${isSelf ? ' <span class="badge bg-secondary-subtle text-secondary fs-9">أنت</span>' : ''}</td>
        <td>${a.email}</td>
        <td>
          <select class="form-select form-select-sm d-inline-block" style="width:140px;" ${isSelf ? 'disabled' : ''} onchange="changeStaffAccountRole('${a.email}', this.value)">
            <option value="Super Admin" ${a.role === 'Super Admin' ? 'selected' : ''}>مشرف عام</option>
            <option value="Admin" ${a.role === 'Admin' ? 'selected' : ''}>مشرف</option>
            <option value="Employee" ${a.role === 'Employee' ? 'selected' : ''}>موظف</option>
            <option value="Warehouse" ${a.role === 'Warehouse' ? 'selected' : ''}>مخازن</option>
          </select>
        </td>
        <td>
          <button class="btn btn-sm btn-outline-danger p-1 border-0" ${disableDelete ? 'disabled' : ''} title="${deleteTitle}" onclick="deleteStaffAdmin('${a.email}')" style="background: ${disableDelete ? '#f1f5f9' : '#fee2e2'}; color: ${disableDelete ? '#94a3b8' : '#ef4444'};"><i class="bi bi-trash"></i></button>
        </td>
      </tr>
    `;
  }).join('');
}

window.changeStaffAccountRole = function(email, newRole) {
  let users = JSON.parse(localStorage.getItem('gpu_users')) || [];
  const idx = users.findIndex(u => u.email === email);
  if (idx === -1) return;

  const wasLastSuperAdmin = users[idx].role === 'Super Admin' &&
    users.filter(u => u.role === 'Super Admin').length <= 1;
  if (wasLastSuperAdmin && newRole !== 'Super Admin') {
    showToast('يجب أن يبقى مشرف عام واحد على الأقل.', 'error');
    renderUsersList();
    return;
  }

  users[idx].role = newRole;
  localStorage.setItem('gpu_users', JSON.stringify(users));
  logAdminActivity(`تم تغيير صلاحية ${email} إلى ${newRole}`);
  showToast(`تم تحديث صلاحية ${email} إلى ${newRole}`, 'success');
  renderUsersList();
};

window.deleteStaffAdmin = function(email) {
  let users = JSON.parse(localStorage.getItem('gpu_users')) || [];
  const target = users.find(u => u.email === email);
  const session = getSession();

  if (!target) return;
  if (session && target.email === session.email) {
    showToast("لا يمكنك حذف حسابك الخاص.", 'error');
    return;
  }
  const superAdminCount = users.filter(u => u.role === 'Super Admin').length;
  if (target.role === 'Super Admin' && superAdminCount <= 1) {
    showToast('يجب أن يبقى مشرف عام واحد على الأقل.', 'error');
    return;
  }

  users = users.filter(u => u.email !== email);
  localStorage.setItem('gpu_users', JSON.stringify(users));
  logAdminActivity(`تم إلغاء صلاحية الموظف: ${email}`);
  showToast('تم حذف حساب الموظف.', 'success');
  renderUsersList();
};

// ==========================================
// TAB 14: Sales Reports (real data, filterable by range)
// ==========================================
let currentReportRange = '7';

function renderReportsList(range) {
  const container = document.getElementById('reports-container');
  if (!container) return;
  if (range) currentReportRange = range;

  document.querySelectorAll('.report-range-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.range === currentReportRange);
  });

  const allOrders = JSON.parse(localStorage.getItem('gpu_orders')) || [];
  const now = new Date();
  let sinceTs = null;
  if (currentReportRange !== 'all') {
    const days = parseInt(currentReportRange, 10);
    sinceTs = now.getTime() - days * 24 * 60 * 60 * 1000;
  }

  const ordersInRange = allOrders.filter(o => {
    const ts = getRecordTimestamp(o);
    return sinceTs === null || (ts !== null && ts >= sinceTs);
  });

  const validOrders = ordersInRange.filter(o => o.status !== 'Cancelled' && o.status !== 'Refunded');
  const totalRevenue = validOrders.reduce((sum, o) => sum + o.total, 0);
  const orderCount = ordersInRange.length;
  const avgOrderValue = validOrders.length ? totalRevenue / validOrders.length : 0;
  const itemsSold = validOrders.reduce((sum, o) => sum + o.items.reduce((s, i) => s + i.quantity, 0), 0);

  // Build a day-by-day revenue series across the selected range (capped at 30 bars for readability)
  let chartDays = currentReportRange === 'all' ? 30 : Math.min(parseInt(currentReportRange, 10), 30);
  const dayBuckets = [];
  for (let i = chartDays - 1; i >= 0; i--) {
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const dayEnd = dayStart.getTime() + 24 * 60 * 60 * 1000;
    const dayTotal = validOrders.filter(o => {
      const ts = getRecordTimestamp(o);
      return ts !== null && ts >= dayStart.getTime() && ts < dayEnd;
    }).reduce((sum, o) => sum + o.total, 0);
    dayBuckets.push({ label: dayStart.toLocaleDateString('ar-EG', { day: 'numeric', month: 'numeric' }), total: dayTotal });
  }
  const maxDayTotal = Math.max(1, ...dayBuckets.map(d => d.total));

  // Status breakdown
  const statusLabels = { 'Pending': 'قيد الانتظار', 'Confirmed': 'مؤكد', 'Preparing': 'جاري التجهيز', 'Shipping': 'قيد الشحن', 'Delivered': 'تم التسليم', 'Cancelled': 'ملغي', 'Refunded': 'مسترجع' };
  const statusColors = { 'Pending': '#f59e0b', 'Confirmed': '#3b82f6', 'Preparing': '#8b5cf6', 'Shipping': '#06b6d4', 'Delivered': '#22c55e', 'Cancelled': '#ef4444', 'Refunded': '#64748b' };
  const statusCounts = {};
  ordersInRange.forEach(o => { statusCounts[o.status] = (statusCounts[o.status] || 0) + 1; });

  // Top selling products within range
  const salesCount = {};
  validOrders.forEach(o => {
    o.items.forEach(i => {
      const key = i.name_ar || i.name_en;
      salesCount[key] = salesCount[key] || { qty: 0, revenue: 0 };
      salesCount[key].qty += i.quantity;
      salesCount[key].revenue += (i.price || 0) * i.quantity;
    });
  });
  const topProducts = Object.entries(salesCount).sort((a, b) => b[1].qty - a[1].qty).slice(0, 5);
  const maxQty = topProducts.length ? topProducts[0][1].qty : 1;

  const rangeLabelMap = { '7': 'آخر 7 أيام', '30': 'آخر 30 يوم', '90': 'آخر 3 أشهر', '365': 'آخر سنة', 'all': 'كل الفترات' };

  container.innerHTML = `
    <div class="row g-3 mb-4">
      <div class="col-6 col-lg-3">
        <div class="report-kpi-card">
          <div class="report-kpi-label">إجمالي الإيرادات</div>
          <div class="report-kpi-value">${Math.round(totalRevenue).toLocaleString()} <span class="fs-9">ج.م</span></div>
          <div class="report-kpi-sub">${rangeLabelMap[currentReportRange]}</div>
        </div>
      </div>
      <div class="col-6 col-lg-3">
        <div class="report-kpi-card">
          <div class="report-kpi-label">عدد الطلبات</div>
          <div class="report-kpi-value">${orderCount}</div>
          <div class="report-kpi-sub">${itemsSold} قطعة مباعة</div>
        </div>
      </div>
      <div class="col-6 col-lg-3">
        <div class="report-kpi-card">
          <div class="report-kpi-label">متوسط قيمة الطلب</div>
          <div class="report-kpi-value">${Math.round(avgOrderValue).toLocaleString()} <span class="fs-9">ج.م</span></div>
          <div class="report-kpi-sub">لكل طلب فعّال</div>
        </div>
      </div>
      <div class="col-6 col-lg-3">
        <div class="report-kpi-card">
          <div class="report-kpi-label">طلبات قيد الانتظار</div>
          <div class="report-kpi-value">${statusCounts['Pending'] || 0}</div>
          <div class="report-kpi-sub">تحتاج متابعة</div>
        </div>
      </div>
    </div>

    <div class="row g-3 mb-4">
      <div class="col-lg-8">
        <div class="admin-card h-100">
          <div class="d-flex justify-content-between align-items-center mb-2">
            <h6 class="fw-bold mb-0 fs-8">الإيرادات اليومية (ج.م)</h6>
            <button class="btn btn-sm btn-outline-secondary fs-9" onclick="exportReportFile()"><i class="bi bi-download me-1"></i>تصدير CSV</button>
          </div>
          ${validOrders.length === 0
            ? `<div class="dash-empty-state"><i class="bi bi-bar-chart"></i>لا توجد مبيعات في هذه الفترة</div>`
            : `<div class="report-bar-chart">
                ${dayBuckets.map(d => `
                  <div class="report-bar-col" title="${d.label}: ${Math.round(d.total).toLocaleString()} ج.م">
                    <div class="report-bar" style="height:${Math.max(2, Math.round((d.total / maxDayTotal) * 100))}%;"></div>
                    <div class="report-bar-label">${d.label}</div>
                  </div>
                `).join('')}
              </div>`
          }
        </div>
      </div>
      <div class="col-lg-4">
        <div class="admin-card h-100">
          <h6 class="fw-bold mb-3 fs-8">حالات الطلبات</h6>
          ${Object.keys(statusCounts).length === 0
            ? `<div class="dash-empty-state"><i class="bi bi-receipt"></i>لا توجد طلبات</div>`
            : Object.entries(statusCounts).sort((a, b) => b[1] - a[1]).map(([status, count]) => `
                <div class="report-status-row">
                  <span class="report-status-dot" style="background:${statusColors[status] || '#94a3b8'};"></span>
                  <span class="report-status-name">${statusLabels[status] || status}</span>
                  <span class="report-status-count">${count}</span>
                </div>
              `).join('')
          }
        </div>
      </div>
    </div>

    <div class="admin-card">
      <h6 class="fw-bold mb-3 fs-8">الأكثر مبيعًا في هذه الفترة</h6>
      ${topProducts.length === 0
        ? `<div class="dash-empty-state"><i class="bi bi-trophy"></i>لا توجد مبيعات مسجلة في هذه الفترة</div>`
        : topProducts.map(([name, data], idx) => `
            <div class="dash-rank-row">
              <div class="dash-rank-badge">${idx + 1}</div>
              <div class="flex-grow-1">
                <div class="d-flex justify-content-between align-items-center">
                  <span class="fs-8 text-dark fw-semibold text-truncate" style="max-width: 260px;">${name}</span>
                  <span class="fs-9 text-muted font-monospace">${Math.round(data.revenue).toLocaleString()} ج.م</span>
                  <span class="badge bg-success-subtle text-success fs-9 font-monospace">${data.qty} قطعة</span>
                </div>
                <div class="dash-rank-bar-track"><div class="dash-rank-bar-fill" style="width:${Math.max(8, Math.round((data.qty / maxQty) * 100))}%;"></div></div>
              </div>
            </div>
          `).join('')
      }
    </div>
  `;
}

function bindReportRangeButtons() {
  document.querySelectorAll('.report-range-btn').forEach(btn => {
    btn.addEventListener('click', () => renderReportsList(btn.dataset.range));
  });
}

window.exportReportFile = function() {
  const allOrders = JSON.parse(localStorage.getItem('gpu_orders')) || [];
  const now = new Date();
  let sinceTs = null;
  if (currentReportRange !== 'all') {
    const days = parseInt(currentReportRange, 10);
    sinceTs = now.getTime() - days * 24 * 60 * 60 * 1000;
  }
  const ordersInRange = allOrders.filter(o => {
    const ts = getRecordTimestamp(o);
    return sinceTs === null || (ts !== null && ts >= sinceTs);
  });

  const rangeLabelMap = { '7': 'Last_7_Days', '30': 'Last_30_Days', '90': 'Last_3_Months', '365': 'Last_Year', 'all': 'All_Time' };
  const filename = `Sales_Report_${rangeLabelMap[currentReportRange]}_${Date.now()}.csv`;

  let content = "Invoice ID,Customer Name,Phone,Date,Status,Items,Total Amount (EGP)\n";
  ordersInRange.forEach(o => {
    const items = o.items.map(i => `${i.name_ar || i.name_en} x${i.quantity}`).join(' | ');
    const custName = o.customer ? o.customer.name : 'Direct Buyer';
    const custPhone = o.customer ? o.customer.phone : '-';
    content += `${o.id},"${custName}","${custPhone}",${o.date},${o.status},"${items}",${Math.round(o.total)}\n`;
  });

  const blob = new Blob(["\uFEFF" + content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.setAttribute("href", url);
  link.setAttribute("download", filename);
  link.style.visibility = "hidden";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  logAdminActivity(`تم تصدير تقرير المبيعات (${rangeLabelMap[currentReportRange]})`);
  showToast(`تم تحميل ملف التقرير: ${filename}`, "success");
};

// ==========================================
// TAB 16: Admin Profile
// ==========================================
function renderProfileView() {
  const profile = JSON.parse(localStorage.getItem('gpu_profile'));
  if (!profile) return;
  
  document.getElementById('profile-fullname').value = profile.fullName;
  document.getElementById('profile-username').value = profile.username;
  document.getElementById('profile-email').value = profile.email;
  document.getElementById('profile-phone').value = profile.phone;
  
  // Show the real current session info (no fabricated IP/device data)
  const historyList = document.getElementById('profile-history-list');
  const session = getSession();
  if (historyList && session) {
    const loginTime = session.loginAt ? new Date(session.loginAt).toLocaleString() : '—';
    historyList.innerHTML = `
      <div class="d-flex align-items-center justify-content-between border-bottom pb-2 mb-2 font-monospace fs-8">
        <div>
          <span class="text-primary font-weight-bold">${session.email}</span>
          <small class="text-muted d-block text-truncate" style="max-width: 240px;">${navigator.userAgent}</small>
        </div>
        <span class="text-muted">${loginTime}</span>
      </div>
    `;
  }
}

// ==========================================
// TAB 19: Activity Audit Log
// ==========================================
function renderActivityLog() {
  const tbody = document.getElementById('activity-log-table-body');
  if (!tbody) return;
  
  const log = JSON.parse(localStorage.getItem('gpu_activity_log')) || [];
  
  if (log.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" class="text-center py-3 text-muted fs-8">لا توجد عمليات مسجلة</td></tr>`;
    return;
  }
  
  tbody.innerHTML = log.map(l => {
    return `
      <tr>
        <td class="font-monospace" style="font-size: 0.75rem;">${l.date}</td>
        <td class="text-start fw-semibold text-dark">${l.action}</td>
        <td class="font-monospace text-primary">${l.user}</td>
      </tr>
    `;
  }).join('');
}

// ==========================================
// GLOBAL SEARCH & FILTERS CONTROLLERS
// ==========================================
window.executeQuickSearch = function(query) {
  query = query.trim().toLowerCase();
  if (!query) {
    refreshDashboardViews();
    return;
  }

  // Filter products, orders, clients
  let products = JSON.parse(localStorage.getItem('gpu_products')) || [];
  let orders = JSON.parse(localStorage.getItem('gpu_orders')) || [];
  let users = JSON.parse(localStorage.getItem('gpu_users')) || [];

  const matchedProds = products.filter(p => p.name_en.toLowerCase().includes(query) || (p.name_ar && p.name_ar.includes(query)) || p.brand.toLowerCase().includes(query));
  const matchedOrders = orders.filter(o => o.id.toLowerCase().includes(query) || (o.customer && o.customer.name.toLowerCase().includes(query)));
  
  // Render search results wrapper in dashboard home dynamically
  const recentOrdersTbody = document.getElementById('recent-orders-tbody');
  if (recentOrdersTbody) {
    recentOrdersTbody.innerHTML = matchedOrders.map(order => {
      return `
        <tr class="table-info">
          <td class="font-monospace text-primary fw-bold">${order.id}</td>
          <td class="fw-semibold text-dark">${order.customer ? order.customer.name : 'Direct Buyer'}</td>
          <td class="text-truncate" style="max-width: 150px;">نتيجة بحث</td>
          <td class="font-monospace text-success fw-bold">${Math.round(order.total).toLocaleString()} EGP</td>
          <td><span class="admin-badge admin-badge-success">${order.status}</span></td>
        </tr>
      `;
    }).join('');
  }
  showToast(`اكتمل البحث: ${matchedProds.length} منتج / ${matchedOrders.length} طلب`, "info");
};

// ==========================================
// SETTINGS RENDERING
// ==========================================
function renderSettingsView() {
  const settings = JSON.parse(localStorage.getItem('gpu_settings'));
  if (!settings) return;
  
  document.getElementById('settings-store-name').value = settings.storeName;
  document.getElementById('settings-email').value = settings.email;
  document.getElementById('settings-phone').value = settings.phone;
  document.getElementById('settings-address').value = settings.address;
  document.getElementById('settings-currency').value = settings.currency;
  document.getElementById('settings-maintenance').checked = settings.maintenanceMode;
}

// ==========================================
// FORM SUBMIT HANDLERS
// ==========================================
function bindFormSubmissions() {
  // Store settings save
  const settingsForm = document.getElementById('settings-form');
  if (settingsForm) {
    settingsForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const newSettings = {
        storeName: document.getElementById('settings-store-name').value.trim(),
        email: document.getElementById('settings-email').value.trim(),
        phone: document.getElementById('settings-phone').value.trim(),
        address: document.getElementById('settings-address').value.trim(),
        currency: document.getElementById('settings-currency').value,
        maintenanceMode: document.getElementById('settings-maintenance').checked
      };
      localStorage.setItem('gpu_settings', JSON.stringify(newSettings));
      logAdminActivity("تم تحديث إعدادات النظام");
      showToast("تم حفظ إعدادات المتجر بنجاح!", "success");
    });
  }

  // Profile save
  const profileForm = document.getElementById('profile-form');
  if (profileForm) {
    profileForm.addEventListener('submit', (e) => {
      e.preventDefault();
      let profile = JSON.parse(localStorage.getItem('gpu_profile'));
      // Display name/username/phone are freely editable cosmetic fields.
      // Email and role stay locked to the authenticated gpu_users account.
      profile.fullName = document.getElementById('profile-fullname').value.trim();
      profile.username = document.getElementById('profile-username').value.trim();
      profile.phone = document.getElementById('profile-phone').value.trim();
      localStorage.setItem('gpu_profile', JSON.stringify(profile));

      // Keep the underlying account record's display name in sync too
      let users = JSON.parse(localStorage.getItem('gpu_users')) || [];
      const session = getSession();
      if (session) {
        const idx = users.findIndex(u => u.email === session.email);
        if (idx !== -1) {
          users[idx].name = profile.fullName;
          localStorage.setItem('gpu_users', JSON.stringify(users));
          session.name = profile.fullName;
          setSession(session);
        }
      }

      logAdminActivity("تم تحديث بيانات الملف الشخصي");
      showToast("تم حفظ بيانات الملف الشخصي!", "success");
      renderSidebarProfile();
      renderAdminTopbar();
    });
  }

  // Add Staff Account form
  const addStaffForm = document.getElementById('add-staff-form');
  if (addStaffForm) {
    addStaffForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('add-staff-name').value.trim();
      const email = document.getElementById('add-staff-email').value.trim().toLowerCase();
      const password = document.getElementById('add-staff-password').value;
      const role = document.getElementById('add-staff-role').value;

      if (password.length < 8) {
        showToast('يجب أن تتكون كلمة المرور من 8 أحرف على الأقل.', 'error');
        return;
      }

      if (window.GpuApi) {
        try {
          const data = await GpuApi.createStaff({ name, email, password, role });
          GpuApi.cacheBackendUser(data.user);
          logAdminActivity(`تم إنشاء حساب موظف: ${email} (${role})`);
          showToast(`تم إنشاء حساب الموظف ${name}.`, 'success');
          addStaffForm.reset();
          renderUsersList();
          return;
        } catch (err) {
          if (!err.isNetworkError) {
            const msg = err.code === 'EMAIL_EXISTS'
              ? 'يوجد حساب بهذا البريد الإلكتروني بالفعل.'
              : err.code === 'SUPER_ADMIN_REQUIRED'
                ? 'يجب أن تكون مشرف عام لإنشاء حسابات الموظفين.'
                : 'تعذر إنشاء حساب الموظف عبر الباك إند.';
            showToast(msg, 'error');
            return;
          }
        }
      }

      let users = JSON.parse(localStorage.getItem('gpu_users')) || [];
      if (users.some(u => u.email.toLowerCase() === email)) {
        showToast('يوجد حساب بهذا البريد الإلكتروني بالفعل.', 'error');
        return;
      }

      const salt = generateSalt();
      const passwordHash = await hashPassword(password, salt);
      users.push({
        name,
        email,
        phone: '',
        date: new Date().toLocaleDateString('en-GB'),
        role,
        salt,
        passwordHash
      });
      localStorage.setItem('gpu_users', JSON.stringify(users));

      logAdminActivity(`تم إنشاء حساب موظف: ${email} (${role})`);
      showToast(`تم إنشاء حساب الموظف ${name}.`, 'success');
      addStaffForm.reset();
      renderUsersList();
    });
  }

  // Add Product form
  const addProductForm = document.getElementById('add-product-form');
  if (addProductForm) {
    addProductForm.addEventListener('submit', (e) => {
      e.preventDefault();
      
      let specsObj = {};
      try {
        specsObj = JSON.parse(document.getElementById('add-specs-json').value);
      } catch (err) {
        showToast("صيغة JSON للمواصفات غير صحيحة!", "error");
        return;
      }

      const imageUrlInput = document.getElementById('add-image-url').value.trim();
      let finalImageHTML = '';
      if (addImageBase64) {
        finalImageHTML = `<img src="${addImageBase64}" class="hardware-vector img-fluid" style="max-height: 180px; object-fit: contain;" />`;
      } else if (imageUrlInput) {
        finalImageHTML = `<img src="${imageUrlInput}" class="hardware-vector img-fluid" style="max-height: 180px; object-fit: contain;" />`;
      } else {
        finalImageHTML = `<svg viewBox="0 0 200 200" class="hardware-vector" width="100%" height="100%">
          <rect x="50" y="30" width="100" height="140" rx="10" ry="10" fill="#0c0d12" stroke="#FF6A00" stroke-width="3" />
          <text x="100" y="150" text-anchor="middle" font-size="10" fill="#ffffff">منتج جديد</text>
        </svg>`;
      }

      const stockVal = parseInt(document.getElementById('add-stock').value) || 0;

      const newProduct = {
        id: Date.now(),
        barcode: 'BC-' + Math.floor(10000000 + Math.random() * 90000000),
        name_en: document.getElementById('add-name-en').value.trim(),
        name_ar: document.getElementById('add-name-ar').value.trim(),
        category: document.getElementById('add-cat-en').value,
        category_en: document.getElementById('add-cat-en').value,
        category_ar: document.getElementById('add-cat-ar').value,
        brand: document.getElementById('add-brand').value.trim(),
        price: parseFloat(document.getElementById('add-price').value),
        discount: parseInt(document.getElementById('add-discount').value) || null,
        stock: stockVal,
        availability_en: stockVal > 0 ? "In Stock" : "Out of Stock",
        availability_ar: stockVal > 0 ? "متوفر في المخزن" : "نفذت الكمية",
        warranty_en: document.getElementById('add-warranty-en').value,
        warranty_ar: document.getElementById('add-warranty-ar').value,
        description_en: document.getElementById('add-desc-en').value.trim(),
        description_ar: document.getElementById('add-desc-ar').value.trim(),
        specs_en: specsObj,
        specs_ar: specsObj,
        image: finalImageHTML
      };

      let products = JSON.parse(localStorage.getItem('gpu_products')) || [];
      products.push(newProduct);
      localStorage.setItem('gpu_products', JSON.stringify(products));

      logAdminActivity(`تم إنشاء منتج جديد: ${newProduct.name_en}`);
      showToast("تم إنشاء المنتج بنجاح!", "success");
      bootstrap.Modal.getInstance(document.getElementById('addProductModal')).hide();
      addProductForm.reset();
      addImageBase64 = '';

      renderProductsList();
      refreshDashboardViews();
    });
  }

  // Edit Product form
  const editProductForm = document.getElementById('edit-product-form');
  if (editProductForm) {
    editProductForm.addEventListener('submit', (e) => {
      e.preventDefault();

      let specsObj = {};
      try {
        specsObj = JSON.parse(document.getElementById('edit-specs-json').value);
      } catch (err) {
        showToast("صيغة JSON للمواصفات غير صحيحة!", "error");
        return;
      }

      const id = parseInt(document.getElementById('edit-product-id').value);
      let products = JSON.parse(localStorage.getItem('gpu_products')) || [];
      const index = products.findIndex(p => p.id === id);

      if (index !== -1) {
        const editImageUrlInput = document.getElementById('edit-image-url').value.trim();
        if (editImageBase64) {
          products[index].image = `<img src="${editImageBase64}" class="hardware-vector img-fluid" style="max-height: 180px; object-fit: contain;" />`;
        } else if (editImageUrlInput) {
          products[index].image = `<img src="${editImageUrlInput}" class="hardware-vector img-fluid" style="max-height: 180px; object-fit: contain;" />`;
        }

        const stockVal = parseInt(document.getElementById('edit-stock').value) || 0;
        products[index].stock = stockVal;
        products[index].availability_en = stockVal > 0 ? "In Stock" : "Out of Stock";
        products[index].availability_ar = stockVal > 0 ? "متوفر في المخزن" : "نفذت الكمية";

        products[index].name_en = document.getElementById('edit-name-en').value.trim();
        products[index].name_ar = document.getElementById('edit-name-ar').value.trim();
        products[index].category_en = document.getElementById('edit-cat-en').value;
        products[index].brand = document.getElementById('edit-brand').value.trim();
        products[index].price = parseFloat(document.getElementById('edit-price').value);
        
        const discount = parseInt(document.getElementById('edit-discount').value) || 0;
        products[index].discount = discount > 0 ? discount : null;
        
        products[index].warranty_en = document.getElementById('edit-warranty-en').value;
        products[index].warranty_ar = document.getElementById('edit-warranty-ar').value;
        products[index].description_en = document.getElementById('edit-desc-en').value.trim();
        products[index].description_ar = document.getElementById('edit-desc-ar').value.trim();
        products[index].specs_en = specsObj;

        localStorage.setItem('gpu_products', JSON.stringify(products));
        logAdminActivity(`تم تعديل المنتج رقم: ${id}`);
        showToast("تم تحديث المنتج بنجاح!", "success");

        bootstrap.Modal.getInstance(document.getElementById('editProductModal')).hide();
        editImageBase64 = '';

        renderProductsList();
        refreshDashboardViews();
      }
    });
  }

  // Add Coupon form
  const addCouponForm = document.getElementById('add-coupon-form');
  if (addCouponForm) {
    addCouponForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const code = document.getElementById('add-coupon-code').value.toUpperCase().trim();
      const discount = parseInt(document.getElementById('add-coupon-discount').value);
      const expiry = document.getElementById('add-coupon-expiry').value;
      const minOrder = parseInt(document.getElementById('add-coupon-min').value);
      const limit = parseInt(document.getElementById('add-coupon-limit').value);
      
      let coupons = JSON.parse(localStorage.getItem('gpu_coupons')) || {};
      coupons[code] = { discount: discount, expiry: expiry, minOrder: minOrder, usageLimit: limit, usageCount: 0 };
      localStorage.setItem('gpu_coupons', JSON.stringify(coupons));
      
      logAdminActivity(`تم إنشاء كود خصم جديد: ${code}`);
      showToast("تم إنشاء كود الخصم بنجاح!", "success");
      bootstrap.Modal.getInstance(document.getElementById('addCouponModal')).hide();
      addCouponForm.reset();
      renderCouponsList();
    });
  }

  // Add Category form
  const addCatForm = document.getElementById('add-category-form');
  if (addCatForm) {
    addCatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = document.getElementById('add-category-name').value.trim();
      let cats = JSON.parse(localStorage.getItem('gpu_categories')) || [];
      cats.push(name);
      localStorage.setItem('gpu_categories', JSON.stringify(cats));
      logAdminActivity(`تم إنشاء قسم جديد: ${name}`);
      showToast("تم إضافة القسم بنجاح!", "success");
      bootstrap.Modal.getInstance(document.getElementById('addCategoryModal')).hide();
      addCatForm.reset();
      renderCategoriesList();
    });
  }

  // Add Brand form
  const addBrandForm = document.getElementById('add-brand-form');
  if (addBrandForm) {
    addBrandForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = document.getElementById('add-brand-name').value.trim();
      let brands = JSON.parse(localStorage.getItem('gpu_brands')) || [];
      brands.push(name);
      localStorage.setItem('gpu_brands', JSON.stringify(brands));
      logAdminActivity(`تم إنشاء ماركة جديدة: ${name}`);
      showToast("تم إضافة الماركة بنجاح!", "success");
      bootstrap.Modal.getInstance(document.getElementById('addBrandModal')).hide();
      addBrandForm.reset();
      renderBrandsList();
    });
  }
}

window.deleteProduct = function(productId) {
  if (confirm("هل أنت متأكد من حذف هذا المنتج نهائيًا؟")) {
    let products = JSON.parse(localStorage.getItem('gpu_products')) || [];
    products = products.filter(p => p.id !== productId);
    localStorage.setItem('gpu_products', JSON.stringify(products));
    renderProductsList();
    refreshDashboardViews();
    logAdminActivity(`تم حذف المنتج رقم: ${productId}`);
    showToast("تم حذف المنتج بنجاح!", "info");
  }
};

window.markNotificationRead = function(id) {
  let notifs = JSON.parse(localStorage.getItem('gpu_notifications')) || [];
  const idx = notifs.findIndex(n => n.id === id);
  if (idx !== -1) {
    notifs[idx].read = true;
    localStorage.setItem('gpu_notifications', JSON.stringify(notifs));
    renderAdminTopbar();
  }
};

window.clearAllNotifications = function() {
  localStorage.setItem('gpu_notifications', JSON.stringify([]));
  renderAdminTopbar();
  showToast("تم مسح سجل التنبيهات!", "info");
};
