// ==========================================
// 0. API CONFIGURATION & AUTH HELPERS
// ==========================================
const API_BASE_URL = ['localhost', '127.0.0.1'].includes(window.location.hostname) ? 'http://localhost:3000' : '';
const ORDERS_API = `${API_BASE_URL}/api/orders`;
const PRODUCTS_API = `${API_BASE_URL}/api/products`;
const AUTH_LOGIN_API = `${API_BASE_URL}/api/admin/login`;
const AUTH_REGISTER_API = `${API_BASE_URL}/api/admin/register`;

let allOrders = [];

function togglePasswordVisibility(inputId, btn) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const icon = btn.querySelector('i');
    if (input.type === 'password') {
        input.type = 'text';
        if (icon) {
            icon.classList.remove('fa-eye');
            icon.classList.add('fa-eye-slash');
        }
    } else {
        input.type = 'password';
        if (icon) {
            icon.classList.remove('fa-eye-slash');
            icon.classList.add('fa-eye');
        }
    }
}

function getLoggedInPartner() {
    try {
        return JSON.parse(localStorage.getItem('footcraft_admin_user'));
    } catch {
        return null;
    }
}

function getAuthHeaders(isJson = true) {
    const token = localStorage.getItem('footcraft_admin_token') || '';
    const headers = { Authorization: `Bearer ${token}` };
    if (isJson) {
        headers['Content-Type'] = 'application/json';
    }
    return headers;
}

function handleUnauthorized(status) {
    if (status === 401) {
        alert('Your security session expired. Please sign in again.');
        logoutPortal();
        return true;
    }
    return false;
}

// ==========================================
// 1. AUTHENTICATION (LOGIN / REGISTER / LOGOUT)
// ==========================================
function switchAuthTab(mode) {
    const loginForm = document.getElementById('adminLoginForm');
    const regForm = document.getElementById('adminRegisterForm');
    const tabLogin = document.getElementById('showLoginTabBtn');
    const tabReg = document.getElementById('showRegisterTabBtn');

    if (mode === 'login') {
        if (loginForm) loginForm.style.display = 'block';
        if (regForm) regForm.style.display = 'none';
        if (tabLogin) tabLogin.classList.add('active');
        if (tabReg) tabReg.classList.remove('active');
    } else {
        if (loginForm) loginForm.style.display = 'none';
        if (regForm) regForm.style.display = 'block';
        if (tabLogin) tabLogin.classList.remove('active');
        if (tabReg) tabReg.classList.add('active');
    }
}

async function handleAdminLogin(event) {
    if (event) event.preventDefault();
    const email = document.getElementById('loginEmail').value.trim();
    const password = document.getElementById('loginPassword').value;

    try {
        const res = await fetch(AUTH_LOGIN_API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Login failed');

        localStorage.setItem('footcraft_admin_token', data.token);
        localStorage.setItem('footcraft_admin_user', JSON.stringify(data.admin));
        showDashboard(data.admin);
    } catch (err) {
        alert(err.message);
    }
}

async function handleAdminRegister(event) {
    if (event) event.preventDefault();
    const name = document.getElementById('regName').value.trim();
    const email = document.getElementById('regEmail').value.trim();
    const password = document.getElementById('regPassword').value;
    const confirmPassword = document.getElementById('regConfirmPassword').value;
    const secretKey = document.getElementById('regSecretKey').value.trim();

    if (password !== confirmPassword) {
        return alert('Passwords do not match! Click the eye icon to verify both password fields match.');
    }

    try {
        const res = await fetch(AUTH_REGISTER_API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, email, password, confirmPassword, secretKey })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Registration failed');

        localStorage.setItem('footcraft_admin_token', data.token);
        localStorage.setItem('footcraft_admin_user', JSON.stringify(data.admin));
        alert('Retailer account registered securely! Welcome to FootCraft.');
        showDashboard(data.admin);
    } catch (err) {
        alert(err.message);
    }
}

function logoutPortal() {
    localStorage.removeItem('footcraft_admin_token');
    localStorage.removeItem('footcraft_admin_user');
    document.getElementById('authSection').style.display = 'block';
    document.getElementById('dashboardSection').style.display = 'none';

    const userBadge = document.getElementById('loggedInUserBadge');
    const logoutBtn = document.getElementById('logoutBtn');
    if (userBadge) userBadge.style.display = 'none';
    if (logoutBtn) logoutBtn.style.display = 'none';
}

function showDashboard(adminUser) {
    document.getElementById('authSection').style.display = 'none';
    document.getElementById('dashboardSection').style.display = 'block';

    const userBadge = document.getElementById('loggedInUserBadge');
    const logoutBtn = document.getElementById('logoutBtn');
    if (userBadge) {
        userBadge.textContent = `${adminUser.name} (${adminUser.email})`;
        userBadge.style.display = 'inline-block';
    }
    if (logoutBtn) {
        logoutBtn.style.display = 'inline-block';
    }

    const supplierInput = document.getElementById('prodSupplier');
    if (supplierInput && !supplierInput.value) {
        supplierInput.value = adminUser.name;
    }

    fetchOrders();
    fetchAdminProducts();
}

// ==========================================
// 2. DASHBOARD TAB NAVIGATION
// ==========================================
function switchDashboardTab(tabName) {
    const ordersPanel = document.getElementById('ordersPanel');
    const productsPanel = document.getElementById('productsPanel');
    const ordersBtn = document.getElementById('tabOrdersBtn');
    const productsBtn = document.getElementById('tabAddProductBtn');

    if (tabName === 'orders') {
        if (ordersPanel) ordersPanel.style.display = 'block';
        if (productsPanel) productsPanel.style.display = 'none';
        if (ordersBtn) ordersBtn.classList.add('active');
        if (productsBtn) productsBtn.classList.remove('active');
    } else {
        if (ordersPanel) ordersPanel.style.display = 'none';
        if (productsPanel) productsPanel.style.display = 'block';
        if (ordersBtn) ordersBtn.classList.remove('active');
        if (productsBtn) productsBtn.classList.add('active');
        fetchAdminProducts();
    }
}

// ==========================================
// 3. PRODUCT UPLOAD (4-8 IMAGES + OPTIONAL VIDEO) & CATALOG
// ==========================================
function previewSelectedImages() {
    const input = document.getElementById('prodImages');
    const hint = document.getElementById('imageCountHint');
    const container = document.getElementById('imagePreviewContainer');
    if (!input || !container) return;

    const files = Array.from(input.files || []);
    container.innerHTML = '';

    if (hint) {
        if (files.length < 4 || files.length > 8) {
            hint.textContent = `Selected ${files.length} image(s). Must select between 4 and 8 images.`;
            hint.style.color = '#dc2626';
        } else {
            hint.textContent = `Ready: ${files.length} images selected.`;
            hint.style.color = '#16a34a';
        }
    }

    files.slice(0, 8).forEach(file => {
        const reader = new FileReader();
        reader.onload = (e) => {
            const img = document.createElement('img');
            img.src = e.target.result;
            img.style.width = '54px';
            img.style.height = '54px';
            img.style.objectFit = 'cover';
            img.style.borderRadius = '6px';
            img.style.border = '1px solid #d1d5db';
            container.appendChild(img);
        };
        reader.readAsDataURL(file);
    });
}

function previewSelectedVideo() {
    const input = document.getElementById('prodVideo');
    const hint = document.getElementById('videoHint');
    if (!input || !hint) return;

    const file = input.files?.[0];
    if (file) {
        const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
        hint.textContent = `Selected video: ${file.name} (${sizeMb} MB)`;
        hint.style.color = '#16a34a';
    } else {
        hint.textContent = 'Optional 360° / 4-sided walkaround video (Max 50MB).';
        hint.style.color = '#6b7280';
    }
}

async function handleAddProduct(event) {
    event.preventDefault();
    const partner = getLoggedInPartner();
    if (!partner) return alert('Please sign in first.');

    const imageInput = document.getElementById('prodImages');
    const videoInput = document.getElementById('prodVideo');
    const imageFiles = Array.from(imageInput.files || []);

    if (imageFiles.length < 4 || imageFiles.length > 8) {
        return alert(`Please select a minimum of 4 and a maximum of 8 product images (currently ${imageFiles.length}).`);
    }

    const btn = document.getElementById('publishProductBtn');
    if (btn) {
        btn.disabled = true;
        btn.innerText = 'Uploading Media & Publishing...';
    }

    const moq = parseInt(document.getElementById('prodMoq').value, 10) || 1;
    const availableCases = parseInt(document.getElementById('prodStock')?.value, 10) || 100;
    const formData = new FormData();

    formData.append('title', document.getElementById('prodTitle').value.trim());
    formData.append('sku', document.getElementById('prodSku').value.trim());
    formData.append('supplier', document.getElementById('prodSupplier').value.trim());
    formData.append('category', document.getElementById('prodCategory').value);
    formData.append('moqCases', moq);
    formData.append('availableCases', availableCases);
    formData.append('tier1Range', `${moq} - 5 Cases`);
    formData.append('tier1Price', parseInt(document.getElementById('tier1Price').value, 10));
    formData.append('tier2Range', '6 - 20 Cases');
    formData.append('tier2Price', parseInt(document.getElementById('tier2Price').value, 10));
    formData.append('tier3Range', '21+ Cases');
    formData.append('tier3Price', parseInt(document.getElementById('tier3Price').value, 10));
    formData.append('specs', document.getElementById('prodSpecs').value.trim());
    formData.append('createdBy', partner.name);
    formData.append('sellerEmail', partner.email);

    imageFiles.forEach(file => formData.append('images', file));
    if (videoInput && videoInput.files?.[0]) {
        formData.append('video', videoInput.files[0]);
    }

    try {
        const res = await fetch(PRODUCTS_API, {
            method: 'POST',
            headers: getAuthHeaders(false),
            body: formData
        });
        if (handleUnauthorized(res.status)) return;

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to add shoe.');

        alert('New shoe with gallery published securely!');
        document.getElementById('addProductForm').reset();
        const previewCont = document.getElementById('imagePreviewContainer');
        if (previewCont) previewCont.innerHTML = '';
        document.getElementById('prodSupplier').value = partner.name;
        await fetchAdminProducts();
    } catch (err) {
        alert(err.message);
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="fa-solid fa-plus"></i> Publish Shoe to Storefront';
        }
    }
}

async function fetchAdminProducts() {
    const tbody = document.getElementById('productsTableBody');
    const partner = getLoggedInPartner();
    if (!tbody || !partner) return;

    try {
        const res = await fetch(`${PRODUCTS_API}?scope=admin&sellerEmail=${encodeURIComponent(partner.email)}`);
        const json = await res.json();
        const products = json.data || [];

        if (products.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:1.5rem; color:#6b7280;">Your warehouse catalog is empty. Add your first shoe above!</td></tr>';
            return;
        }

        tbody.innerHTML = '';
        products.forEach(p => {
            const stockCount = p.available_cases !== undefined && p.available_cases !== null ? p.available_cases : 100;
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td><img src="${p.image_url}" alt="${escapeHTML(p.title)}" class="product-thumb-sm"></td>
                <td><strong>${escapeHTML(p.sku)}</strong></td>
                <td>${escapeHTML(p.title)}<br><small style="color:#6b7280;">${escapeHTML(p.category)}</small></td>
                <td>${escapeHTML(p.supplier)}</td>
                <td>₹${p.tier1_price} / pr<br><small style="color:#047857; font-weight:600;">Stock: ${stockCount} cases (MOQ: ${p.moq_cases})</small></td>
                <td>
                    <button type="button" class="btn-delete" onclick="deleteProduct(${p.id})">
                        <i class="fa-solid fa-trash"></i> Remove
                    </button>
                </td>
            `;
            tbody.appendChild(tr);
        });
    } catch (err) {
        console.error('Error loading products:', err);
    }
}

async function deleteProduct(id) {
    const partner = getLoggedInPartner();
    if (!partner) return;
    if (!confirm('Remove this shoe from your catalog?')) return;

    try {
        const res = await fetch(`${PRODUCTS_API}/${id}`, {
            method: 'DELETE',
            headers: getAuthHeaders(true)
        });
        if (handleUnauthorized(res.status)) return;

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to delete item');
        await fetchAdminProducts();
    } catch (err) {
        alert(err.message);
    }
}

// ==========================================
// 4. ORDERS & LIVE TRACKING MANAGEMENT
// ==========================================
async function fetchOrders() {
    const tbody = document.getElementById('ordersTableBody');
    const statusMsg = document.getElementById('statusMsg');
    const partner = getLoggedInPartner();
    if (!tbody || !partner) return;

    if (statusMsg) statusMsg.textContent = 'Syncing orders with PostgreSQL...';
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:2rem;">Loading orders...</td></tr>';

    try {
        const response = await fetch(ORDERS_API, {
            headers: getAuthHeaders(true)
        });
        if (handleUnauthorized(response.status)) return;

        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Failed to fetch orders');

        allOrders = result.data || [];
        const totalCases = allOrders.reduce((sum, o) => sum + (parseInt(o.case_qty, 10) || 0), 0);
        if (statusMsg) {
            statusMsg.textContent = `Showing ${allOrders.length} order(s) • ${totalCases} total cases (${(totalCases * 12).toLocaleString('en-IN')} pairs)`;
        }
        renderOrdersTable(allOrders);
    } catch (error) {
        console.error('Error loading orders:', error);
        if (statusMsg) statusMsg.textContent = 'Failed to load orders.';
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:#dc2626; padding:2rem;">Error loading orders: ${error.message}</td></tr>`;
    }
}

function formatStatusLabel(code) {
    const map = {
        ORDER_PLACED: 'Order Placed',
        PACKED: 'Packed at Warehouse',
        IN_TRANSIT: 'In Transit',
        OUT_FOR_DELIVERY: 'Out for Delivery',
        DELIVERED: 'Delivered'
    };
    return map[code] || code || 'Order Placed';
}

function renderOrdersTable(orders) {
    const tbody = document.getElementById('ordersTableBody');
    if (!tbody) return;

    if (orders.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:2rem; color:#6b7280;">No orders received yet for your listed products.</td></tr>';
        return;
    }

    tbody.innerHTML = '';
    orders.forEach(order => {
        const dateObj = new Date(order.created_at);
        const formattedDate = dateObj.toLocaleDateString('en-IN', {
            day: '2-digit', month: 'short', year: 'numeric'
        });

        const buyerInfo = order.buyer_email ? `<br><small style="color:#6b7280;">${escapeHTML(order.buyer_email)}</small>` : '';
        const phoneInfo = order.buyer_phone ? `<br><small style="color:#4b5563;">${escapeHTML(order.buyer_phone)}</small>` : '';
        const payMethod = order.payment_method || 'CASH_ON_DELIVERY';
        const payBadge = order.payment_status === 'PAID_ONLINE'
            ? `<span style="background:#dcfce7; color:#166534; font-size:0.74rem; padding:2px 6px; border-radius:4px; display:inline-block; margin-top:4px;">PAID ONLINE (${escapeHTML(payMethod)})</span>`
            : `<span style="background:#fef3c7; color:#92400e; font-size:0.74rem; padding:2px 6px; border-radius:4px; display:inline-block; margin-top:4px;">${escapeHTML(payMethod)}</span>`;

        const statusLabel = formatStatusLabel(order.order_status);
        const noteText = order.tracking_note ? `<br><small style="color:#6b7280;">${escapeHTML(order.tracking_note)}</small>` : '';

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><strong>#FC-${order.id}</strong><br><small style="color:#6b7280;">${formattedDate}</small></td>
            <td>${escapeHTML(order.business_name)}${buyerInfo}${phoneInfo}</td>
            <td>${escapeHTML(order.sku)}</td>
            <td><span class="badge-qty">${order.case_qty} Cases (${order.case_qty * 12} Pairs)</span><br>${payBadge}</td>
            <td><span class="badge-status">${escapeHTML(statusLabel)}</span>${noteText}</td>
            <td>
                <button type="button" class="btn-edit" onclick="openEditModal(${order.id})">
                    <i class="fa-solid fa-truck-fast"></i> Track / Edit
                </button>
                <button type="button" class="btn-delete" onclick="deleteOrder(${order.id})">
                    <i class="fa-solid fa-trash"></i>
                </button>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

function openEditModal(id) {
    const order = allOrders.find(o => o.id === id);
    if (!order) return;

    document.getElementById('editOrderId').value = order.id;
    document.getElementById('editBusinessName').value = order.business_name;
    document.getElementById('editSku').value = order.sku;
    document.getElementById('editCaseQty').value = order.case_qty;
    document.getElementById('editPaymentStatus').value = order.payment_status || 'COD_DUE_ON_DELIVERY';
    document.getElementById('editOrderStatus').value = order.order_status || 'ORDER_PLACED';
    document.getElementById('editTrackingNote').value = order.tracking_note || '';
    document.getElementById('editModal').style.display = 'flex';
}

function closeEditModal() {
    document.getElementById('editModal').style.display = 'none';
}

async function saveEdit(event) {
    event.preventDefault();
    const partner = getLoggedInPartner();
    if (!partner) return;

    const id = document.getElementById('editOrderId').value;
    const businessName = document.getElementById('editBusinessName').value.trim();
    const sku = document.getElementById('editSku').value.trim();
    const caseQty = parseInt(document.getElementById('editCaseQty').value, 10);
    const paymentStatus = document.getElementById('editPaymentStatus').value;
    const orderStatus = document.getElementById('editOrderStatus').value;
    const trackingNote = document.getElementById('editTrackingNote').value.trim();

    try {
        const response = await fetch(`${ORDERS_API}/${id}`, {
            method: 'PUT',
            headers: getAuthHeaders(true),
            body: JSON.stringify({ businessName, sku, caseQty, paymentStatus, orderStatus, trackingNote })
        });
        if (handleUnauthorized(response.status)) return;

        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Failed to update order');

        closeEditModal();
        await fetchOrders();
    } catch (error) {
        console.error('Update error:', error);
        alert(error.message);
    }
}

async function deleteOrder(id) {
    const partner = getLoggedInPartner();
    if (!partner) return;
    if (!confirm(`Are you sure you want to delete Order #FC-${id}?`)) return;

    try {
        const response = await fetch(`${ORDERS_API}/${id}`, {
            method: 'DELETE',
            headers: getAuthHeaders(true)
        });
        if (handleUnauthorized(response.status)) return;

        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Failed to delete order');

        await fetchOrders();
    } catch (error) {
        console.error('Delete error:', error);
        alert(error.message);
    }
}

function escapeHTML(str) {
    return String(str).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

window.addEventListener('click', (e) => {
    const modal = document.getElementById('editModal');
    if (e.target === modal) closeEditModal();
});

document.addEventListener('DOMContentLoaded', () => {
    const savedUser = getLoggedInPartner();
    const savedToken = localStorage.getItem('footcraft_admin_token');
    if (savedUser && savedToken) {
        showDashboard(savedUser);
    }
});