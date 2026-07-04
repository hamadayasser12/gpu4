(function () {
  const API_BASE = window.GPU_API_BASE || '';

  async function request(path, options = {}) {
    const fetchOptions = {
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      },
      ...options
    };

    if (fetchOptions.body && typeof fetchOptions.body !== 'string') {
      fetchOptions.body = JSON.stringify(fetchOptions.body);
    }

    let response;
    try {
      response = await fetch(`${API_BASE}${path}`, fetchOptions);
    } catch (err) {
      err.isNetworkError = true;
      throw err;
    }

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const err = new Error(data.error || 'REQUEST_FAILED');
      err.status = response.status;
      err.code = data.error || 'REQUEST_FAILED';
      err.data = data;
      throw err;
    }

    return data;
  }

  function sessionFromUser(user) {
    if (!user) return null;
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      phone: user.phone || '',
      role: user.role || 'Customer',
      loginAt: new Date().toISOString()
    };
  }

  function cacheBackendUser(user) {
    if (!user) return;
    try {
      const users = JSON.parse(localStorage.getItem('gpu_users')) || [];
      const idx = users.findIndex((u) => String(u.email).toLowerCase() === String(user.email).toLowerCase());
      const cached = {
        ...(idx >= 0 ? users[idx] : {}),
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone || '',
        role: user.role || 'Customer',
        active: user.active !== false,
        date: user.createdAt ? new Date(user.createdAt).toLocaleDateString('en-GB') : (idx >= 0 ? users[idx].date : new Date().toLocaleDateString('en-GB')),
        backendManaged: true
      };

      if (idx >= 0) {
        users[idx] = cached;
      } else {
        users.push(cached);
      }

      localStorage.setItem('gpu_users', JSON.stringify(users));
    } catch (err) {
      console.warn('Could not cache backend user locally.', err);
    }
  }

  async function hydrateSession(options = {}) {
    const requireStaff = !!options.requireStaff;
    try {
      const data = await request('/api/auth/me');
      if (requireStaff && !data.isStaff) {
        clearSession();
        return null;
      }

      const session = sessionFromUser(data.user);
      if (typeof setSession === 'function') setSession(session);
      cacheBackendUser(data.user);
      return data;
    } catch (err) {
      if (!err.isNetworkError && err.status) {
        clearSession();
      }
      return null;
    }
  }

  window.GpuApi = {
    request,
    sessionFromUser,
    cacheBackendUser,
    hydrateSession,
    register(payload) {
      return request('/api/auth/register', {
        method: 'POST',
        body: payload
      });
    },
    login(payload) {
      return request('/api/auth/login', {
        method: 'POST',
        body: payload
      });
    },
    me() {
      return request('/api/auth/me');
    },
    logout() {
      return request('/api/auth/logout', { method: 'POST' }).catch(() => ({ ok: false }));
    },
    createStaff(payload) {
      return request('/api/admin/staff', {
        method: 'POST',
        body: payload
      });
    },
    listUsers() {
      return request('/api/admin/users');
    },
    getStore(collection) {
      return request(`/api/store/${collection}`);
    },
    updateStore(collection, payload) {
      return request(`/api/admin/store/${collection}`, {
        method: 'PUT',
        body: { payload }
      });
    },
    createOrder(payload) {
      return request('/api/orders', {
        method: 'POST',
        body: payload
      });
    }
  };
})();
