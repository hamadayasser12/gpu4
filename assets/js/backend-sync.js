// GPU Trades - backend sync layer
// Bridges the existing localStorage-driven UI code (main.js / admin.js / cart-wishlist.js)
// with the real PostgreSQL-backed store API in server/server.js, WITHOUT rewriting
// every page's logic. It works by:
//   1) Pulling every shared collection from the backend into localStorage BEFORE any
//      other script runs (synchronous XHR, on purpose, so there is no race condition).
//   2) Patching localStorage.setItem so that whenever staff code in admin.js saves one
//      of the shared collections, the same payload is also PUSHED to the backend
//      (PUT /api/admin/store/:collection), so changes persist in Postgres and are
//      visible from any browser/device, not just the one that made the change.
(function () {
  var KEY_TO_COLLECTION = {
    gpu_products: 'products',
    gpu_categories: 'categories',
    gpu_brands: 'brands',
    gpu_coupons: 'coupons',
    gpu_offers: 'offers',
    gpu_orders: 'orders',
    gpu_messages: 'messages',
    gpu_reviews: 'reviews',
    gpu_notifications: 'notifications',
    gpu_settings: 'settings'
  };

  // 1) Pull fresh data from the backend before the rest of the page's scripts run.
  //    A synchronous XHR is used deliberately: every other script on these pages
  //    (products-data.js, main.js, admin.js) reads straight from localStorage the
  //    moment it loads, so an async fetch here would still leave a race condition.
  Object.keys(KEY_TO_COLLECTION).forEach(function (key) {
    var collection = KEY_TO_COLLECTION[key];
    try {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', '/api/store/' + collection, false); // false = synchronous
      xhr.withCredentials = true;
      xhr.send(null);
      if (xhr.status >= 200 && xhr.status < 300) {
        var data = JSON.parse(xhr.responseText);
        if (typeof data.payload !== 'undefined') {
          localStorage.setItem(key, JSON.stringify(data.payload));
        }
      }
    } catch (err) {
      // Backend unreachable (e.g. offline dev preview without the Node server running):
      // silently fall back to whatever is already cached in localStorage.
    }
  });

  // 2) Push writes back to the backend so staff changes persist for everyone.
  var originalSetItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    originalSetItem.apply(this, arguments);

    var collection = KEY_TO_COLLECTION[key];
    if (!collection) return;

    var payload;
    try {
      payload = JSON.parse(value);
    } catch (err) {
      payload = value;
    }

    fetch('/api/admin/store/' + collection, {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload: payload })
    }).catch(function () {
      // Guests writing to these keys (e.g. default empty values on first load) will
      // get a 401/403 here since they're not staff - that's expected and harmless.
    });
  };

  window.GpuBackendSync = {
    KEY_TO_COLLECTION: KEY_TO_COLLECTION,
    refresh: function (key) {
      var collection = KEY_TO_COLLECTION[key];
      if (!collection) return Promise.resolve(null);
      return fetch('/api/store/' + collection, { credentials: 'include' })
        .then(function (res) { return res.ok ? res.json() : null; })
        .then(function (data) {
          if (data && typeof data.payload !== 'undefined') {
            originalSetItem.call(localStorage, key, JSON.stringify(data.payload));
          }
          return data;
        })
        .catch(function () { return null; });
    }
  };
})();
