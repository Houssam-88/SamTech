const API = '';
let token = localStorage.getItem('token') || null;
let currentCashSummary = null;
let lowStockCount = 0;

function showToast(msg, type = 'success') {
    const toast = document.getElementById('toast');
    toast.textContent = msg;
    toast.className = 'toast show ' + type;
    setTimeout(() => toast.className = 'toast', 3000);
}

async function apiCall(path, method = 'GET', body = null) {
    const opts = { method, headers: { 'Content-Type': 'application/json' } };
    if (token) opts.headers['Authorization'] = 'Bearer ' + token;
    if (body) opts.body = JSON.stringify(body);
    const res = await fetch(API + path, opts);
    if (res.status === 401) { logout(); throw new Error('Unauthorized'); }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error');
    return data;
}

async function checkActivation() {
    try {
        const res = await fetch('/api/license/status');
        const data = await res.json();
        if (data.activated) return true;
        if (data.expired) {
            document.getElementById('activationError').textContent = 'License expired.';
            document.getElementById('activationError').style.display = 'block';
        } else if (data.error === 'machine_mismatch') {
            document.getElementById('activationError').textContent = data.message;
            document.getElementById('activationError').style.display = 'block';
        }
    } catch (e) {}
    document.getElementById('loginScreen').style.display = 'none';
    document.getElementById('activationScreen').style.display = 'flex';
    return false;
}

async function activateProgram() {
    const key = document.getElementById('activationKey').value.trim();
    const errEl = document.getElementById('activationError');
    errEl.style.display = 'none';
    try {
        const res = await fetch('/api/license/activate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Invalid key');
        document.getElementById('activationScreen').style.display = 'none';
        document.getElementById('loginScreen').style.display = 'flex';
        showToast(t('activate_success'));
    } catch (e) {
        errEl.textContent = e.message;
        errEl.style.display = 'block';
    }
}

document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('loginEmail').value;
    const password = document.getElementById('loginPassword').value;
    try {
        const data = await apiCall('/api/auth/owner-login', 'POST', { email, password });
        token = data.token;
        localStorage.setItem('token', token);
        localStorage.setItem('userName', data.user.name);
        showApp();
        showToast(t('welcome') + ' ' + data.user.name);
    } catch (err) { showToast(err.message, 'error'); }
});

function logout() {
    token = null;
    localStorage.removeItem('token');
    document.getElementById('loginScreen').style.display = 'flex';
    document.getElementById('appLayout').classList.remove('active');
}

document.getElementById('logoutBtn').addEventListener('click', logout);

function showApp() {
    document.getElementById('loginScreen').style.display = 'none';
    document.getElementById('appLayout').classList.add('active');
    loadDashboard(); loadProducts(); loadSellers(); loadSales(); loadLowStock();
}

document.querySelectorAll('.sidebar nav a[data-page]').forEach(link => {
    link.addEventListener('click', () => {
        document.querySelectorAll('.sidebar nav a').forEach(a => a.classList.remove('active'));
        link.classList.add('active');
        const page = link.dataset.page;
        document.querySelectorAll('.page').forEach(p => p.style.display = 'none');
        document.getElementById('page-' + page).style.display = 'block';
        if (page === 'dashboard') loadDashboard();
        if (page === 'products') loadProducts();
        if (page === 'inventory') loadInventory();
        if (page === 'sellers') loadSellers();
        if (page === 'sales') loadSales();
        if (page === 'reports') loadReports();
        if (page === 'cashclosing') loadCashClosingPage();
        if (page === 'settings') loadSettings();
    });
});

async function loadDashboard() {
    try {
        const products = await apiCall('/api/products');
        const sales = await apiCall('/api/sales/all');
        const sellers = await apiCall('/api/sellers');
        const activeSales = sales.filter(s => s.status !== 'cancelled');
        document.getElementById('statProducts').textContent = products.length;
        document.getElementById('statSales').textContent = activeSales.length;
        document.getElementById('statRevenue').textContent = 'R$ ' + activeSales.reduce((s, x) => s + x.total, 0).toFixed(2);
        document.getElementById('statSellers').textContent = sellers.filter(s => s.active).length;
        document.getElementById('statLowStock').textContent = lowStockCount;
        await loadLowStock();
    } catch (e) { console.error(e); }
}

async function loadLowStock() {
    try {
        const items = await apiCall('/api/inventory/low-stock');
        lowStockCount = items.length;
        document.getElementById('statLowStock').textContent = items.length;
        
        const badge = document.getElementById('lowStockBadge');
        if (items.length > 0) {
            badge.textContent = items.length;
            badge.style.display = 'inline-block';
        } else {
            badge.style.display = 'none';
        }
        
        const alert = document.getElementById('lowStockAlert');
        if (items.length > 0) {
            alert.style.display = 'block';
            document.getElementById('lowStockList').innerHTML = items.map(p => `
                <div style="display:flex;justify-content:space-between;padding:10px 0;border-bottom:1px solid #FECACA;align-items:center">
                    <div style="display:flex;align-items:center;gap:10px">
                        ${p.image_url ? `<img src="${p.image_url}" style="width:40px;height:40px;object-fit:cover;border-radius:6px">` : ''}
                        <div>
                            <strong>${p.name}</strong>
                            ${p.brand ? `<div style="font-size:12px;color:#7A6A5F">${p.brand}</div>` : ''}
                        </div>
                    </div>
                    <div style="color:#E53935;font-weight:700">${p.quantity_full} / ${p.min_stock}</div>
                </div>
            `).join('');
        } else {
            alert.style.display = 'none';
        }
    } catch (e) { console.error(e); }
}

async function loadProducts() {
    try {
        const all = await apiCall('/api/products');
        const parents = all.filter(p => !p.parent_id);
        const tbody = document.getElementById('productsTable');
        tbody.innerHTML = parents.map(p => {
            const kids = all.filter(c => c.parent_id === p.id);
            const kidsLabel = kids.length > 0 ? ` <span style="color:#D4A574;font-size:12px">(${kids.length} ${t('subtypes')})</span>` : '';
            return `
                <tr>
                    <td>${p.name}${kidsLabel}</td>
                    <td>${p.brand || '-'}</td>
                    <td>R$ ${(p.price_sell || 0).toFixed(2)}</td>
                    <td>${p.quantity_full || 0}</td>
                    <td>
                        <button class="btn btn-sm btn-primary" onclick='openProductModal(${JSON.stringify(p)})'>${t('edit')}</button>
                        <button class="btn btn-sm btn-danger" onclick="deleteProduct(${p.id})">${t('delete')}</button>
                    </td>
                </tr>
                ${kids.map(k => `
                    <tr style="background:#FAF6F2">
                        <td style="padding-inline-start:40px">↳ ${k.name}</td>
                        <td>${k.brand || '-'}</td>
                        <td>R$ ${(k.price_sell || 0).toFixed(2)}</td>
                        <td>${k.quantity_full || 0}</td>
                        <td>
                            <button class="btn btn-sm btn-primary" onclick='openProductModal(${JSON.stringify(k)})'>${t('edit')}</button>
                            <button class="btn btn-sm btn-danger" onclick="deleteProduct(${k.id})">${t('delete')}</button>
                        </td>
                    </tr>
                `).join('')}
            `;
        }).join('');
    } catch (e) { showToast(e.message, 'error'); }
}

async function openProductModal(product = null) {
    document.getElementById('productModalTitle').textContent = product ? t('edit') : t('add_product');
    document.getElementById('productId').value = product?.id || '';
    document.getElementById('productName').value = product?.name || '';
    document.getElementById('productBrand').value = product?.brand || '';
    document.getElementById('productPrice').value = product?.price_sell || '';
    document.getElementById('productCost').value = product?.price_cost || '';
    document.getElementById('productQuantity').value = product?.quantity_full || 0;
    document.getElementById('productMinStock').value = product?.min_stock || 5;
    document.getElementById('productImageUrl').value = product?.image_url || '';
    document.getElementById('productImagePreview').innerHTML = product?.image_url ? `<img src="${product.image_url}" style="max-width:120px;border-radius:8px">` : '';
    try {
        const products = await apiCall('/api/products');
        const parents = products.filter(p => !p.parent_id && p.id !== product?.id);
        const select = document.getElementById('productParent');
        select.innerHTML = '<option value="">—</option>' +
            parents.map(p => `<option value="${p.id}" ${product?.parent_id === p.id ? 'selected' : ''}>${p.name}</option>`).join('');
    } catch (e) {}
    document.getElementById('productModal').classList.add('active');
}

async function uploadProductImage(input) {
    if (!input.files || !input.files[0]) return;
    const formData = new FormData();
    formData.append('image', input.files[0]);
    try {
        const res = await fetch('/api/products/upload-image', {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + token },
            body: formData
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        document.getElementById('productImageUrl').value = data.url;
        document.getElementById('productImagePreview').innerHTML = `<img src="${data.url}" style="max-width:120px;border-radius:8px">`;
        showToast(t('upload_success'));
    } catch (e) { showToast(e.message, 'error'); }
}

async function saveProduct() {
    const id = document.getElementById('productId').value;
    const minStock = parseInt(document.getElementById('productMinStock').value) || 5;
    const body = {
        name: document.getElementById('productName').value,
        brand: document.getElementById('productBrand').value,
        parent_id: document.getElementById('productParent').value ? parseInt(document.getElementById('productParent').value) : null,
        image_url: document.getElementById('productImageUrl').value || null,
        price_sell: parseFloat(document.getElementById('productPrice').value) || 0,
        price_cost: parseFloat(document.getElementById('productCost').value) || 0,
        quantity_full: parseInt(document.getElementById('productQuantity').value) || 0,
        min_stock: minStock
    };
    try {
        if (id) {
            await apiCall('/api/products/' + id, 'PUT', body);
            await apiCall('/api/inventory/' + id + '/min-stock', 'PUT', { min_stock: minStock });
        } else {
            await apiCall('/api/products', 'POST', body);
        }
        closeModal('productModal'); loadProducts(); loadLowStock(); showToast(t('save_success'));
    } catch (e) { showToast(e.message, 'error'); }
}

async function deleteProduct(id) {
    if (!confirm(t('confirm_delete'))) return;
    try {
        await apiCall('/api/products/' + id, 'DELETE');
        loadProducts(); loadLowStock(); showToast(t('delete_success'));
    } catch (e) { showToast(e.message, 'error'); }
}

async function loadInventory() {
    try {
        const products = await apiCall('/api/products');
        const tbody = document.getElementById('inventoryTable');
        tbody.innerHTML = products.map(p => {
            const isLow = (p.quantity_full || 0) <= (p.min_stock || 5);
            return `
                <tr style="${isLow ? 'background:#FEF2F2' : ''}">
                    <td>${isLow ? '⚠️ ' : ''}${p.name}</td>
                    <td style="${isLow ? 'color:#E53935;font-weight:700' : ''}">${p.quantity_full || 0}</td>
                    <td>${p.quantity_open || 0}</td>
                    <td>
                        <input type="number" value="${p.min_stock || 5}" style="width:70px;padding:6px;border:2px solid #E5DDD5;border-radius:6px;font-family:inherit"
                            onchange="updateMinStock(${p.id}, this.value)">
                    </td>
                    <td>
                        <button class="btn btn-sm btn-success" onclick="addStock(${p.id})">+ ${t('add')}</button>
                        <button class="btn btn-sm btn-primary" onclick="openBox(${p.id})">${t('open_box')}</button>
                    </td>
                </tr>
            `;
        }).join('');
    } catch (e) { showToast(e.message, 'error'); }
}

async function updateMinStock(productId, value) {
    try {
        await apiCall('/api/inventory/' + productId + '/min-stock', 'PUT', { min_stock: parseInt(value) || 0 });
        showToast(t('save_success'));
        loadLowStock();
    } catch (e) { showToast(e.message, 'error'); }
}

async function addStock(productId) {
    const qty = parseInt(prompt(t('ask_quantity'))) || 0;
    if (qty <= 0) return;
    try {
        await apiCall('/api/inventory/' + productId + '/add', 'POST', { quantity: qty });
        loadInventory(); loadLowStock(); showToast(t('stock_added'));
    } catch (e) { showToast(e.message, 'error'); }
}

async function openBox(productId) {
    const qty = parseInt(prompt(t('ask_open_box_qty'))) || 1;
    try {
        await apiCall('/api/inventory/' + productId + '/open', 'POST', { quantity: qty });
        loadInventory(); showToast(t('box_opened'));
    } catch (e) { showToast(e.message, 'error'); }
}

async function loadSellers() {
    try {
        const sellers = await apiCall('/api/sellers');
        const tbody = document.getElementById('sellersTable');
        tbody.innerHTML = sellers.map(s => `
            <tr>
                <td>${s.name}</td>
                <td>${s.pin}</td>
                <td>${s.active ? '✅' : '❌'}</td>
                <td>
                    <button class="btn btn-sm btn-primary" onclick='openSellerModal(${JSON.stringify(s)})'>${t('edit')}</button>
                    <button class="btn btn-sm btn-danger" onclick="deleteSeller(${s.id})">${t('delete')}</button>
                </td>
            </tr>
        `).join('');
    } catch (e) { showToast(e.message, 'error'); }
}

function openSellerModal(seller = null) {
    document.getElementById('sellerModalTitle').textContent = seller ? t('edit') : t('add_seller');
    document.getElementById('sellerId').value = seller?.id || '';
    document.getElementById('sellerName').value = seller?.name || '';
    document.getElementById('sellerPin').value = seller?.pin || '';
    document.getElementById('sellerLanguage').value = seller?.language || 'pt';
    document.getElementById('sellerModal').classList.add('active');
}

async function saveSeller() {
    const id = document.getElementById('sellerId').value;
    const body = {
        name: document.getElementById('sellerName').value,
        pin: document.getElementById('sellerPin').value,
        language: document.getElementById('sellerLanguage').value
    };
    try {
        if (id) await apiCall('/api/sellers/' + id, 'PUT', body);
        else await apiCall('/api/sellers', 'POST', body);
        closeModal('sellerModal'); loadSellers(); showToast(t('save_success'));
    } catch (e) { showToast(e.message, 'error'); }
}

async function deleteSeller(id) {
    if (!confirm(t('confirm_delete'))) return;
    try {
        await apiCall('/api/sellers/' + id, 'DELETE');
        loadSellers(); showToast(t('deactivate_success'));
    } catch (e) { showToast(e.message, 'error'); }
}

async function loadSales() {
    try {
        const sales = await apiCall('/api/sales/all');
        const tbody = document.getElementById('salesTable');
        tbody.innerHTML = sales.map(s => {
            const isCancelled = s.status === 'cancelled';
            const statusLabel = isCancelled ? `<span style="color:#E53935;font-weight:600">${t('cancelled')}</span>` : `<span style="color:#4CAF50;font-weight:600">${t('active')}</span>`;
            const cancelBtn = isCancelled ? '' : `<button class="btn btn-sm btn-danger" onclick="cancelSale(${s.id})">${t('cancel')}</button>`;
            return `
                <tr style="${isCancelled ? 'opacity:0.6' : ''}">
                    <td>#${s.id}</td>
                    <td>${s.seller_name}</td>
                    <td>${s.customer_name || '-'}</td>
                    <td><strong>${s.total_items}</strong></td>
                    <td style="${isCancelled ? 'text-decoration:line-through' : ''}">R$ ${s.total.toFixed(2)}</td>
                    <td>${new Date(s.created_at).toLocaleString()}</td>
                    <td>${statusLabel}</td>
                    <td>
                        <button class="btn btn-sm btn-primary" onclick="viewSaleDetails(${s.id})">${t('view_details')}</button>
                        ${cancelBtn}
                    </td>
                </tr>
            `;
        }).join('');
    } catch (e) { showToast(e.message, 'error'); }
}

async function cancelSale(saleId) {
    if (!confirm(t('confirm_cancel_sale'))) return;
    try {
        await apiCall('/api/sales/' + saleId + '/cancel', 'POST');
        showToast(t('cancel_sale_success'));
        loadSales(); loadDashboard(); loadProducts(); loadLowStock();
    } catch (e) { showToast(e.message, 'error'); }
}

async function viewSaleDetails(saleId) {
    try {
        const sale = await apiCall('/api/sales/' + saleId);
        document.getElementById('saleDetailsInfo').innerHTML = `
            <strong>${t('customer')}:</strong> ${sale.customer_name || '-'} &nbsp;|&nbsp;
            <strong>${t('payment')}:</strong> ${sale.payment_method || '-'} &nbsp;|&nbsp;
            <strong>${t('frete')}:</strong> R$ ${(sale.frete || 0).toFixed(2)}
        `;
        const tbody = document.getElementById('saleDetailsTable');
        tbody.innerHTML = sale.items.map(item => `
            <tr>
                <td>${item.product_name}</td>
                <td>${item.quantity}</td>
                <td>R$ ${item.unit_price.toFixed(2)}</td>
                <td>R$ ${item.subtotal.toFixed(2)}</td>
            </tr>
        `).join('');
        document.getElementById('saleDetailsModal').classList.add('active');
    } catch (e) { showToast(e.message, 'error'); }
}

async function loadReports() {
    try {
        const r = await apiCall('/api/sales/report/summary');
        document.getElementById('reportToday').textContent = 'R$ ' + r.today.total.toFixed(2);
        document.getElementById('reportWeek').textContent = 'R$ ' + r.week.total.toFixed(2);
        document.getElementById('reportMonth').textContent = 'R$ ' + r.month.total.toFixed(2);
        const tbody = document.getElementById('topProductsTable');
        tbody.innerHTML = r.topProducts.map(p => `
            <tr><td>${p.name}</td><td>${p.qty}</td><td>R$ ${p.total.toFixed(2)}</td></tr>
        `).join('');
    } catch (e) { showToast(e.message, 'error'); }
}

// ============ إغلاق الصندوق ============
function loadCashClosingPage() {
    const dateInput = document.getElementById('closingDate');
    if (!dateInput.value) dateInput.value = new Date().toISOString().slice(0, 10);
    loadCashSummary();
    loadCashHistory();
}

async function loadCashSummary() {
    const date = document.getElementById('closingDate').value;
    try {
        const data = await apiCall('/api/cash-closing/summary?date=' + date);
        currentCashSummary = data;
        document.getElementById('cashTotalSales').textContent = 'R$ ' + data.total_sales.toFixed(2);
        document.getElementById('cashCount').textContent = data.sales_count;
        document.getElementById('cashCancelled').textContent = 'R$ ' + data.total_cancelled.toFixed(2);
        const paymentLabels = { dinheiro: 'Dinheiro', cartao: 'Cartão', pix: 'PIX' };
        const paymentTable = document.getElementById('cashPaymentTable');
        paymentTable.innerHTML = data.by_payment.length === 0
            ? `<tr><td colspan="3" style="text-align:center;color:#999">${t('no_sales')}</td></tr>`
            : data.by_payment.map(p => `
                <tr><td>${paymentLabels[p.payment_method] || p.payment_method}</td><td>${p.count}</td><td>R$ ${p.total.toFixed(2)}</td></tr>
            `).join('');
        const sellerTable = document.getElementById('cashSellerTable');
        sellerTable.innerHTML = data.by_seller.length === 0
            ? `<tr><td colspan="3" style="text-align:center;color:#999">${t('no_sales')}</td></tr>`
            : data.by_seller.map(s => `
                <tr><td>${s.name}</td><td>${s.count}</td><td>R$ ${s.total.toFixed(2)}</td></tr>
            `).join('');
        document.getElementById('expectedCash').value = 'R$ ' + data.expected_cash.toFixed(2);
        document.getElementById('expectedCash').dataset.value = data.expected_cash;
        if (data.existing_closing) {
            document.getElementById('countedCash').value = data.existing_closing.counted_cash;
            document.getElementById('cashNotes').value = data.existing_closing.notes || '';
            document.getElementById('countedCash').disabled = true;
            document.getElementById('cashNotes').disabled = true;
            document.getElementById('closeCashBtn').disabled = true;
            document.getElementById('closeCashBtn').textContent = t('already_closed_btn');
        } else {
            document.getElementById('countedCash').disabled = false;
            document.getElementById('cashNotes').disabled = false;
            document.getElementById('closeCashBtn').disabled = false;
            document.getElementById('closeCashBtn').textContent = t('close_cash');
            document.getElementById('countedCash').value = 0;
            document.getElementById('cashNotes').value = '';
        }
        calcDifference();
    } catch (e) { showToast(e.message, 'error'); }
}

function calcDifference() {
    const expected = parseFloat(document.getElementById('expectedCash').dataset.value) || 0;
    const counted = parseFloat(document.getElementById('countedCash').value) || 0;
    const diff = counted - expected;
    const el = document.getElementById('cashDifference');
    el.value = 'R$ ' + diff.toFixed(2);
    el.style.color = Math.abs(diff) < 0.01 ? '#4CAF50' : (diff > 0 ? '#4CAF50' : '#E53935');
}

async function closeCashRegister() {
    const date = document.getElementById('closingDate').value;
    if (!confirm(t('confirm_close_cash'))) return;
    try {
        await apiCall('/api/cash-closing/close', 'POST', {
            closing_date: date,
            counted_cash: parseFloat(document.getElementById('countedCash').value) || 0,
            notes: document.getElementById('cashNotes').value
        });
        showToast(t('cash_closed_success'));
        loadCashSummary();
        loadCashHistory();
    } catch (e) {
        if (e.message.includes('already_closed')) showToast(t('already_closed'), 'error');
        else showToast(e.message, 'error');
    }
}

async function loadCashHistory() {
    try {
        const history = await apiCall('/api/cash-closing/history');
        const tbody = document.getElementById('cashHistoryTable');
        if (history.length === 0) {
            tbody.innerHTML = `<tr><td colspan="3" style="text-align:center;color:#999">${t('no_history')}</td></tr>`;
            return;
        }
        tbody.innerHTML = history.map(c => `
            <tr>
                <td>${c.closing_date}</td>
                <td>R$ ${c.total_sales.toFixed(2)}</td>
                <td style="color:${Math.abs(c.difference) < 0.01 ? '#4CAF50' : '#E53935'};font-weight:600">
                    ${c.difference >= 0 ? '+' : ''}R$ ${c.difference.toFixed(2)}
                </td>
            </tr>
        `).join('');
    } catch (e) { showToast(e.message, 'error'); }
}

function printCashReport() {
    if (!currentCashSummary) { showToast('Load summary first', 'error'); return; }
    const data = currentCashSummary;
    const paymentLabels = { dinheiro: 'Dinheiro', cartao: 'Cartão', pix: 'PIX' };
    const counted = parseFloat(document.getElementById('countedCash').value) || 0;
    const diff = counted - data.expected_cash;
    const notes = document.getElementById('cashNotes').value;
    const w = window.open('', '_blank', 'width=800,height=900');
    w.document.write(`
        <html><head><title>Fechamento de Caixa - ${data.date}</title>
        <style>
            body { font-family: Arial, sans-serif; padding: 30px; max-width: 700px; margin: 0 auto; color: #222; }
            h1 { text-align: center; color: #8B5E3C; font-size: 22px; margin-bottom: 4px; }
            .subtitle { text-align: center; color: #666; font-size: 13px; margin-bottom: 20px; }
            h2 { font-size: 15px; color: #8B5E3C; margin: 20px 0 10px; border-bottom: 2px solid #8B5E3C; padding-bottom: 4px; }
            table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
            th, td { padding: 8px 10px; text-align: left; border-bottom: 1px solid #ddd; font-size: 13px; }
            th { background: #FAF6F2; font-weight: 600; }
            .box { background: #FAF6F2; padding: 16px; border-radius: 8px; margin: 16px 0; }
            .box-row { display: flex; justify-content: space-between; padding: 6px 0; font-size: 14px; }
            .box-row.total { font-size: 16px; font-weight: 700; border-top: 1px solid #999; padding-top: 10px; margin-top: 6px; }
            .diff-pos { color: #4CAF50; font-weight: 700; }
            .diff-neg { color: #E53935; font-weight: 700; }
            .footer { text-align: center; color: #666; font-size: 12px; margin-top: 30px; }
        </style>
        </head><body>
        <h1>SamTech</h1>
        <p class="subtitle">Fechamento de Caixa - ${data.date}</p>
        <div class="box">
            <div class="box-row"><span>Vendas Realizadas:</span><span>${data.sales_count}</span></div>
            <div class="box-row"><span>Vendas Canceladas:</span><span>${data.cancelled_count}</span></div>
            <div class="box-row total"><span>TOTAL DE VENDAS:</span><span>R$ ${data.total_sales.toFixed(2)}</span></div>
        </div>
        <h2>Por Forma de Pagamento</h2>
        <table><thead><tr><th>Forma</th><th>Qtd.</th><th>Total</th></tr></thead>
        <tbody>${data.by_payment.map(p => `<tr><td>${paymentLabels[p.payment_method] || p.payment_method}</td><td>${p.count}</td><td>R$ ${p.total.toFixed(2)}</td></tr>`).join('')}</tbody></table>
        <h2>Por Vendedor</h2>
        <table><thead><tr><th>Vendedor</th><th>Qtd.</th><th>Total</th></tr></thead>
        <tbody>${data.by_seller.map(s => `<tr><td>${s.name}</td><td>${s.count}</td><td>R$ ${s.total.toFixed(2)}</td></tr>`).join('')}</tbody></table>
        <h2>Conferência de Dinheiro</h2>
        <div class="box">
            <div class="box-row"><span>Dinheiro Esperado:</span><span>R$ ${data.expected_cash.toFixed(2)}</span></div>
            <div class="box-row"><span>Dinheiro Contado:</span><span>R$ ${counted.toFixed(2)}</span></div>
            <div class="box-row total"><span>Diferença:</span><span class="${Math.abs(diff) < 0.01 ? '' : (diff > 0 ? 'diff-pos' : 'diff-neg')}">${diff >= 0 ? '+' : ''}R$ ${diff.toFixed(2)}</span></div>
        </div>
        ${notes ? `<h2>Observações</h2><p>${notes}</p>` : ''}
        <p class="footer">Documento gerado em ${new Date().toLocaleString()}</p>
        </body></html>
    `);
    w.document.close();
    w.focus();
    setTimeout(() => { w.print(); }, 500);
}

async function loadSettings() {
    try {
        const store = await apiCall('/api/settings/store');
        document.getElementById('settingStoreName').value = store.name || '';
        document.getElementById('settingLanguage').value = store.language || 'pt';
        document.getElementById('settingNfEnabled').checked = !!store.nf_enabled;
    } catch (e) { showToast(e.message, 'error'); }
}

async function saveSettings() {
    try {
        await apiCall('/api/settings/store', 'PUT', {
            name: document.getElementById('settingStoreName').value,
            language: document.getElementById('settingLanguage').value,
            nf_enabled: document.getElementById('settingNfEnabled').checked
        });
        showToast(t('settings_saved'));
    } catch (e) { showToast(e.message, 'error'); }
}

async function backupDatabase() {
    try {
        const result = await apiCall('/api/settings/backup', 'POST');
        showToast(t('backup_success') + ': ' + result.backup);
    } catch (e) { showToast(e.message, 'error'); }
}

function restoreDatabase() { document.getElementById('restoreFile').click(); }

async function performRestore(input) {
    if (!input.files || !input.files[0]) return;
    const file = input.files[0];
    if (!confirm(t('confirm_restore'))) { input.value = ''; return; }
    try {
        const arrayBuffer = await file.arrayBuffer();
        const res = await fetch('/api/settings/restore', {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/octet-stream' },
            body: arrayBuffer
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Restore failed');
        showToast(t('restore_success'));
        setTimeout(() => window.location.reload(), 2000);
    } catch (e) { showToast(e.message, 'error'); }
    input.value = '';
}

function closeModal(id) { document.getElementById(id).classList.remove('active'); }

document.addEventListener('DOMContentLoaded', async () => {
    const activated = await checkActivation();
    if (!activated) return;
    if (token) showApp();
    else document.getElementById('loginScreen').style.display = 'flex';
});