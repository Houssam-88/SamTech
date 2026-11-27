let token = null;
let sellerInfo = null;
let products = [];
let allProducts = [];
let cart = [];
let pinBuffer = '';
let lastSale = null;
let saleMode = 'varejo';
let savedCustomers = [];
let pendingRequests = 0;
let storeName = 'SamTech';

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>\"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#39;' }[char]));
}

function showToast(msg, type = 'success') {
    const toast = document.getElementById('toast');
    toast.textContent = msg;
    toast.className = 'toast show ' + type;
    setTimeout(() => toast.className = 'toast', 2500);
}

async function apiCall(path, method = 'GET', body = null) {
    pendingRequests++;
    document.getElementById('globalLoading')?.classList.add('visible');
    const opts = { method, headers: { 'Content-Type': 'application/json' } };
    if (token) opts.headers['Authorization'] = 'Bearer ' + token;
    if (body) opts.body = JSON.stringify(body);
    try {
        const res = await fetch(path, opts);
        const responseText = await res.text();
        let data;
        try { data = JSON.parse(responseText); }
        catch (parseError) {
            console.error('Non-JSON API response', { method, path, status: res.status, body: responseText.slice(0, 180) });
            throw new Error(`رد الخادم ليس JSON للمسار ${method} ${path} (HTTP ${res.status}). إذا حدّثت البرنامج للتو، أعد تشغيل الخادم.`);
        }
        if (!res.ok) throw new Error(data.error || 'Error');
        return data;
    } finally {
        pendingRequests = Math.max(0, pendingRequests - 1);
        if (!pendingRequests) document.getElementById('globalLoading')?.classList.remove('visible');
    }
}

function buildKeypad() {
    const keypad = document.getElementById('pinKeypad');
    const keys = ['1','2','3','4','5','6','7','8','9','','0','⌫'];
    keypad.innerHTML = keys.map(k => {
        if (k === '') return '<div></div>';
        return `<button class="pin-key ${k === '0' ? 'zero' : ''}" onclick="pressPin('${k}')">${k}</button>`;
    }).join('');
}

function pressPin(key) {
    if (key === '⌫') pinBuffer = pinBuffer.slice(0, -1);
    else pinBuffer += key;
    updatePinDots();
}

function updatePinDots() {
    const display = document.getElementById('pinDisplay');
    display.innerHTML = Array.from(pinBuffer, () => '<div class="pin-dot filled"></div>').join('') || '<div class="pin-dot"></div><div class="pin-dot"></div><div class="pin-dot"></div><div class="pin-dot"></div>';
    document.getElementById('pinLoginButton').disabled = pinBuffer.length < 4;
}

async function loginWithPin() {
    if (pinBuffer.length < 4) return;
    document.getElementById('pinLoginButton').disabled = true;
    try {
        const data = await apiCall('/api/auth/seller-login', 'POST', { pin: pinBuffer });
        token = data.token;
        sellerInfo = data.user;
        document.getElementById('sellerName').textContent = sellerInfo.name;
        
        document.getElementById('pinScreen').style.display = 'none';
        document.getElementById('sellerApp').classList.add('active');
        try {
            const store = await apiCall('/api/settings/store');
            storeName = String(store.name || '').trim() || 'SamTech';
            document.getElementById('salesHistoryStoreName').textContent = storeName;
        } catch (e) { storeName = 'SamTech'; }
        await loadProducts();
        loadSavedCustomers();
        syncPendingSales();
    } catch (e) {
        showToast(t('wrong_pin'), 'error');
        pinBuffer = '';
        updatePinDots();
    }
}

function logout() {
    token = null; sellerInfo = null; cart = []; pinBuffer = '';
    saleMode = 'varejo';
    setSaleModeButtons();
    updatePinDots();
    document.getElementById('pinScreen').style.display = 'flex';
    document.getElementById('sellerApp').classList.remove('active');
}

function toggleSellerMenu(forceClose = false) {
    const menu = document.getElementById('sellerMenu');
    const trigger = document.getElementById('sellerMenuTrigger');
    const open = forceClose ? false : !menu.classList.contains('open');
    menu.classList.toggle('open', open);
    trigger.setAttribute('aria-expanded', String(open));
}

async function loadSavedCustomers() {
    try {
        savedCustomers = await apiCall('/api/customers');
        const list = document.getElementById('savedCustomersList');
        list.replaceChildren(...savedCustomers.map(c => {
            const option = document.createElement('option');
            option.value = c.name;
            option.label = [c.phone, c.cpf].filter(Boolean).join(' · ');
            return option;
        }));
    } catch (e) { savedCustomers = []; }
}

function fillSavedCustomer(name) {
    const customer = savedCustomers.find(c => c.name.toLocaleLowerCase() === String(name).trim().toLocaleLowerCase());
    if (!customer) return;
    document.getElementById('customerPhone').value = customer.phone || '';
    document.getElementById('customerCpf').value = customer.cpf || '';
    document.getElementById('customerCep').value = customer.cep || '';
    document.getElementById('customerAddress').value = customer.address || '';
}

async function loadProducts() {
    try {
        allProducts = await apiCall('/api/products');
        for (const p of [...allProducts]) {
            if (!p.parent_id) {
                try {
                    const detail = await apiCall('/api/products/' + p.id);
                    if (detail.children && detail.children.length > 0) {
                        allProducts = allProducts.concat(detail.children);
                    }
                } catch (e) {}
            }
        }
        products = allProducts.filter(p => !p.parent_id);
        try { localStorage.setItem('samtechProductsCache', JSON.stringify(allProducts)); } catch (_) {}
        renderProducts(products);
    } catch (e) {
        // Without a server connection, fall back to the last cached catalog so
        // the seller can keep ringing up sales that will sync later.
        const cached = loadProductsCache();
        if (cached) {
            allProducts = cached;
            products = allProducts.filter(p => !p.parent_id);
            renderProducts(products);
            showToast('وضع عدم الاتصال: المنتجات من آخر نسخة محفوظة.', 'error');
        } else {
            showToast(e.message, 'error');
        }
    }
}

function loadProductsCache() {
    try {
        const raw = localStorage.getItem('samtechProductsCache');
        return raw ? JSON.parse(raw) : null;
    } catch (_) { return null; }
}

function renderProducts(list) {
    const container = document.getElementById('productsList');
    if (list.length === 0) {
        container.innerHTML = `<p style="text-align:center;color:#999;padding:40px">${t('no_products')}</p>`;
        return;
    }
    const parents = list.filter(p => !p.parent_id);
    const children = allProducts.filter(p => p.parent_id);
    
    container.innerHTML = parents.map(p => {
        const kids = children.filter(c => c.parent_id === p.id);
        const isGroup = kids.length > 0;
        const img = p.image_url ? `<img src="${p.image_url}" style="width:60px;height:60px;object-fit:cover;border-radius:8px;margin-inline-end:12px">` : '';
        
        if (isGroup) {
            return `
                <div class="product-card group-card" onclick="openGroup(${p.id})">
                    ${img}
                    <div class="product-info" style="flex:1">
                        <h4>${p.name} <span style="font-size:12px;color:#D4A574">(${kids.length} ${t('subtypes')})</span></h4>
                        <p>${p.brand || ''}</p>
                        <div class="product-stock">${t('click_to_view_subtypes')}</div>
                    </div>
                    <div style="font-size:24px">›</div>
                </div>
            `;
        } else {
            const out = (!p.quantity_full || p.quantity_full <= 0);
            return `
                <div class="product-card ${out ? 'out-of-stock' : ''}" onclick="addToCart(${p.id})">
                    ${img}
                    <div class="product-info" style="flex:1">
                        <h4>${p.name}</h4>
                        <p>${p.brand || ''}</p>
                        <div class="product-stock">${p.quantity_full || 0} ${t('available')}</div>
                    </div>
                        <div style="text-align:end">
                            <div class="product-price">R$ ${getProductPrice(p).toFixed(2)}</div>
                        </div>
                </div>
            `;
        }
    }).join('');
}

async function openGroup(parentId) {
    try {
        const data = await apiCall('/api/products/' + parentId);
        const kids = data.children || [];
        if (kids.length === 0) { showToast(t('no_subtypes'), 'error'); return; }
        
        // وضع عرض الأنواع الفرعية
        document.getElementById('checkoutTitle').textContent = data.name + ' - ' + t('choose_type');
        document.getElementById('addProductBtn').style.display = 'none';
        document.getElementById('backBtn').style.display = 'inline-block';
        document.getElementById('checkoutEditSection').style.display = 'block';
        document.getElementById('checkoutReviewSection').style.display = 'none';
        document.getElementById('checkoutLiveTotals').style.display = 'none';
        document.querySelectorAll('#checkoutModal .form-group').forEach(el => el.style.display = 'none');
        document.querySelectorAll('#checkoutModal .modal-actions').forEach(el => el.style.display = 'none');
        
        const list = document.getElementById('cartItemsList');
        list.innerHTML = kids.map(k => `
            <div class="cart-item" onclick="addToCart(${k.id}); backToCart();">
                ${k.image_url ? `<img src="${k.image_url}" alt="${k.name}" style="width:54px;height:54px;object-fit:cover;border-radius:8px">` : ''}
                <div style="flex:1">
                    <strong>${k.name}</strong><br>
                    <small>${k.quantity_full || 0} ${t('available')}</small>
                </div>
                <div class="product-price">R$ ${getProductPrice(k).toFixed(2)}</div>
            </div>
        `).join('');
        
        document.getElementById('checkoutModal').classList.add('active');
    } catch (e) { showToast(e.message, 'error'); }
}

function getProductPrice(product) {
    if (saleMode === 'atacado') {
        return product.price_wholesale > 0 ? product.price_wholesale : (product.price_sell || 0);
    }
    return product.price_sell || 0;
}

function getMinimumPrice(product) {
    if (!product) return 0;
    if (saleMode === 'atacado') {
        return product.price_wholesale > 0 ? product.price_wholesale : (product.price_sell || 0);
    }
    return product.price_sell || 0;
}

function setSaleMode(mode) {
    saleMode = mode === 'atacado' ? 'atacado' : 'varejo';
    setSaleModeButtons();
    cart.forEach(item => {
        const product = allProducts.find(p => p.id === item.product_id);
        if (product) item.unit_price = getProductPrice(product);
    });
    updateCartBar();
    renderProducts(products);
}

function setSaleModeButtons() {
    const retail = document.getElementById('retailModeBtn');
    const wholesale = document.getElementById('wholesaleModeBtn');
    if (retail) retail.classList.toggle('active', saleMode === 'varejo');
    if (wholesale) wholesale.classList.toggle('active', saleMode === 'atacado');
}

function addToCart(productId) {
    const product = allProducts.find(p => p.id === productId);
    if (!product) return;
    const unitPrice = getProductPrice(product);
    const existing = cart.find(i => i.product_id === productId);
    if (existing) {
        if (existing.quantity >= product.quantity_full) { showToast(t('no_stock'), 'error'); return; }
        existing.quantity++;
    } else {
        cart.push({
            product_id: productId,
            name: product.name,
            unit_price: unitPrice,
            quantity: 1,
            max: product.quantity_full
        });
    }
    updateCartBar();
    showToast(t('added') + ': ' + product.name);
}

function roundMoney(value) {
    return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function formatMoney(value) {
    return 'R$ ' + Number(value || 0).toFixed(2);
}

function getCheckoutTotals() {
    const subtotal = roundMoney(cart.reduce((sum, item) => sum + roundMoney(item.unit_price * item.quantity), 0));
    const freight = Math.max(0, Number(document.getElementById('frete')?.value) || 0);
    const baseTotal = roundMoney(subtotal + freight);
    const isCredit = document.getElementById('paymentMethod')?.value === 'cartao';
    const enteredCreditTotal = Number(document.getElementById('creditFinalTotal')?.value);
    const creditFinalTotal = Number.isFinite(enteredCreditTotal) && enteredCreditTotal > 0 ? roundMoney(enteredCreditTotal) : null;
    const finalTotal = isCredit ? creditFinalTotal : baseTotal;
    return { subtotal, freight, baseTotal, isCredit, creditFinalTotal, finalTotal,
        machineFee: creditFinalTotal === null ? null : roundMoney(creditFinalTotal - baseTotal) };
}

function updateCheckoutTotalPreview() {
    const preview = document.getElementById('checkoutLiveTotals');
    if (!preview) return;
    const totals = getCheckoutTotals();
    const rows = [
        [t('items_subtotal'), formatMoney(totals.subtotal)],
        [t('frete'), formatMoney(totals.freight)]
    ];
    if (totals.isCredit) {
        rows.push([t('total_before_card_fee'), formatMoney(totals.baseTotal)]);
        if (totals.machineFee !== null) rows.push([t('machine_fee_amount'), formatMoney(totals.machineFee)]);
        rows.push([t('final_total'), totals.finalTotal === null ? t('enter_credit_final_price') : formatMoney(totals.finalTotal)]);
    } else {
        rows.push([t('final_total'), formatMoney(totals.baseTotal)]);
    }
    preview.innerHTML = rows.map(([label, value], index) =>
        `<div class="checkout-total-row ${index === rows.length - 1 ? 'is-final' : ''}"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`
    ).join('');
    const cartTotal = document.getElementById('cartTotal');
    if (cartTotal) cartTotal.textContent = formatMoney(totals.finalTotal ?? totals.baseTotal);
}

function updateCartBar() {
    const bar = document.getElementById('cartBar');
    const app = document.getElementById('sellerApp');
    if (cart.length === 0) { bar.style.display = 'none'; app?.classList.remove('has-cart'); return; }
    bar.style.display = 'flex';
    app?.classList.add('has-cart');
    updateCheckoutTotalPreview();
}

function openCheckout() {
    if (cart.length === 0) return;
    const checkoutModal = document.getElementById('checkoutModal');
    const isOpeningCheckout = !checkoutModal.classList.contains('active');
    if (isOpeningCheckout) {
        document.getElementById('paymentMethod').value = '';
        document.getElementById('creditInstallments').value = '';
        document.getElementById('creditFinalTotal').value = '';
    }
    document.getElementById('checkoutEditSection').style.display = 'block';
    document.getElementById('checkoutReviewSection').style.display = 'none';
    document.getElementById('checkoutLiveTotals').style.display = 'block';
    document.getElementById('checkoutTitle').textContent = t('checkout');
    document.getElementById('addProductBtn').style.display = 'inline-block';
    document.getElementById('backBtn').style.display = 'none';
    document.querySelectorAll('#checkoutEditSection .form-group').forEach(el => el.style.display = 'block');
    document.querySelectorAll('#checkoutEditSection .modal-actions').forEach(el => el.style.display = 'flex');
    const list = document.getElementById('cartItemsList');
    list.innerHTML = cart.map((item, idx) => {
        const minimum = getMinimumPrice(allProducts.find(p => p.id === item.product_id));
        return `<div class="cart-item checkout-cart-item">
            <div class="checkout-item-name"><strong>${escapeHtml(item.name)}</strong><small>${t('minimum_price')}: ${formatMoney(minimum)}</small></div>
            <label class="checkout-item-price"><span>${t('sale_price')}</span><input type="number" step="0.01" min="${minimum}" value="${item.unit_price.toFixed(2)}" aria-label="${t('sale_price')}" onchange="changeItemPrice(${idx}, this.value)"></label>
            <div class="qty-controls">
                <button class="qty-btn" onclick="changeQty(${idx}, -1)" aria-label="${t('decrease_quantity')}">−</button>
                <span style="min-width:24px;text-align:center;font-weight:600">${item.quantity}</span>
                <button class="qty-btn" onclick="changeQty(${idx}, 1)" aria-label="${t('increase_quantity')}">+</button>
                <button class="qty-btn remove-cart-item" onclick="removeItem(${idx})" aria-label="${t('remove')}">×</button>
            </div>
            <strong class="checkout-item-subtotal">${formatMoney(roundMoney(item.unit_price * item.quantity))}</strong>
        </div>`;
    }).join('');
    toggleCreditInstallments();
    checkoutModal.classList.add('active');
}

function continueShopping() {
    document.getElementById('checkoutModal').classList.remove('active');
    updateCartBar();
}

function backToCart() {
    if (cart.length > 0) openCheckout();
    else document.getElementById('checkoutModal').classList.remove('active');
}

function cancelCheckout() {
    document.getElementById('checkoutModal').classList.remove('active');
    document.getElementById('paymentMethod').value = '';
    document.getElementById('creditInstallments').value = '';
    document.getElementById('creditFinalTotal').value = '';
    toggleCreditInstallments();
    updateCartBar();
}

function removeItem(idx) {
    cart.splice(idx, 1);
    updateCartBar();
    if (cart.length === 0) document.getElementById('checkoutModal').classList.remove('active');
    else openCheckout();
}

function changeQty(idx, delta) {
    const item = cart[idx];
    const newQty = item.quantity + delta;
    if (newQty <= 0) return removeItem(idx);
    if (newQty > item.max) { showToast(t('no_stock'), 'error'); return; }
    item.quantity = newQty;
    openCheckout();
}

function changeItemPrice(idx, value) {
    const product = allProducts.find(p => p.id === cart[idx].product_id);
    if (!product) return;
    const price = Number(value);
    const minimum = getMinimumPrice(product);
    if (!Number.isFinite(price) || price < minimum - 0.001) {
        showToast(`${t('minimum_price')}: ${formatMoney(minimum)}`, 'error');
        openCheckout();
        return;
    }
    cart[idx].unit_price = roundMoney(price);
    openCheckout();
}

function toggleCreditInstallments() {
    const group = document.getElementById('creditInstallmentsGroup');
    if (!group) return;
    const isCredit = document.getElementById('paymentMethod').value === 'cartao';
    group.hidden = !isCredit;
    group.style.display = isCredit ? 'block' : 'none';
    const feeNotice = document.getElementById('creditFeeNotice');
    if (feeNotice) feeNotice.style.display = isCredit ? 'block' : 'none';
    const finalInput = document.getElementById('creditFinalTotal');
    if (isCredit && finalInput) finalInput.min = (getCheckoutTotals().baseTotal + 0.01).toFixed(2);
    updateCheckoutTotalPreview();
}

function validateCheckout() {
    const customerName = document.getElementById('customerName').value.trim();
    if (!customerName) {
        showToast(t('customer_required'), 'error');
        document.getElementById('customerName')?.focus();
        return false;
    }
    const paymentMethod = document.getElementById('paymentMethod').value;
    if (!paymentMethod) {
        showToast(t('payment_method_required'), 'error');
        document.getElementById('paymentMethod')?.focus();
        return false;
    }
    const totals = getCheckoutTotals();
    if (totals.isCredit) {
        const installments = Number(document.getElementById('creditInstallments').value);
        if (!Number.isInteger(installments) || installments < 1 || installments > 12) {
            showToast(t('installments_required'), 'error');
            document.getElementById('creditInstallments')?.focus();
            return false;
        }
        if (totals.creditFinalTotal === null || totals.creditFinalTotal <= totals.baseTotal) {
            showToast(`${t('credit_final_total')}: ${formatMoney(totals.baseTotal + 0.01)}+`, 'error');
            document.getElementById('creditFinalTotal')?.focus();
            return false;
        }
    }
    return true;
}

function reviewSale() {
    if (!validateCheckout()) return;
    const totals = getCheckoutTotals();
    const paymentMethod = document.getElementById('paymentMethod').value;
    const paymentLabels = { dinheiro: t('cash'), cartao: t('credit'), pix: 'PIX' };
    const items = cart.map(item => `<div class="order-review-item"><div><strong>${escapeHtml(item.name)}</strong><small>${item.quantity} × ${formatMoney(item.unit_price)}</small></div><strong>${formatMoney(roundMoney(item.quantity * item.unit_price))}</strong></div>`).join('');
    const details = [
        [t('order_date'), new Date().toLocaleString()],
        [t('order_seller'), sellerInfo?.name || ''],
        [t('order_number'), t('assigned_after_confirmation')],
        [t('order_customer'), document.getElementById('customerName').value.trim()],
        [t('phone'), document.getElementById('customerPhone').value.trim()],
        ['CPF', document.getElementById('customerCpf').value.trim()],
        ['CEP', document.getElementById('customerCep').value.trim()],
        [t('address'), document.getElementById('customerAddress').value.trim()],
        [t('sale_type'), saleMode === 'atacado' ? t('sale_wholesale') : t('sale_retail')],
        [t('payment'), paymentLabels[paymentMethod] || paymentMethod]
    ].filter(([, value]) => value);
    if (totals.freight > 0) details.push([t('frete'), formatMoney(totals.freight)]);
    if (totals.isCredit) {
        details.push([t('credit_installments'), document.getElementById('creditInstallments').value]);
        details.push([t('machine_fee_amount'), formatMoney(totals.machineFee)]);
    }
    details.push([t('issue_invoice'), document.getElementById('nfRequested').checked ? t('yes') : t('no')]);
    document.getElementById('orderReviewDetails').innerHTML = `
        <div class="order-review-section-title">${t('order_products')} (${cart.reduce((sum, item) => sum + item.quantity, 0)})</div>
        ${items}
        <div class="order-review-subtotal"><span>${t('items_subtotal')}</span><strong>${formatMoney(totals.subtotal)}</strong></div>
        ${details.map(([label, value]) => `<div class="order-review-info"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join('')}
    `;
    document.getElementById('orderReviewFinalTotal').textContent = formatMoney(totals.finalTotal);
    document.getElementById('checkoutEditSection').style.display = 'none';
    document.getElementById('checkoutReviewSection').style.display = 'block';
    document.getElementById('checkoutTitle').textContent = t('order_summary');
    document.getElementById('addProductBtn').style.display = 'none';
    document.getElementById('backBtn').style.display = 'none';
}

function editOrder() {
    document.getElementById('checkoutReviewSection').style.display = 'none';
    document.getElementById('checkoutEditSection').style.display = 'block';
    document.getElementById('checkoutTitle').textContent = t('checkout');
    document.getElementById('addProductBtn').style.display = 'inline-block';
    toggleCreditInstallments();
}

let saleSubmitting = false;

async function confirmSale() {
    if (saleSubmitting || !validateCheckout()) return;
    const customerName = document.getElementById('customerName').value.trim();
    const paymentMethod = document.getElementById('paymentMethod').value;
    const totals = getCheckoutTotals();
    const body = {
        customer_name: customerName,
        customer_phone: document.getElementById('customerPhone').value,
        customer_cpf: document.getElementById('customerCpf').value,
        customer_cep: document.getElementById('customerCep').value,
        customer_address: document.getElementById('customerAddress').value,
        frete: totals.freight,
        payment_method: paymentMethod,
        credit_installments: totals.isCredit ? Number(document.getElementById('creditInstallments').value) : 1,
        credit_final_total: totals.isCredit ? totals.creditFinalTotal : null,
        nf_requested: document.getElementById('nfRequested').checked,
        sale_type: saleMode,
        items: cart.map(item => ({ product_id: item.product_id, quantity: item.quantity, unit_price: item.unit_price }))
    };
    saleSubmitting = true;
    const confirmButton = document.querySelector('#checkoutReviewSection .btn-success');
    if (confirmButton) confirmButton.disabled = true;
    try {
        if (navigator.onLine === false) {
            queueSale(body);
            resetCheckoutAfterSale();
            showToast('تم حفظ البيع محلياً. سيُزامن تلقائياً عند عودة الاتصال.', 'success');
            return;
        }
        const result = await apiCall('/api/sales', 'POST', body);
        cart = [];
        updateCartBar();
        document.getElementById('checkoutModal').classList.remove('active');
        document.getElementById('customerName').value = '';
        document.getElementById('customerPhone').value = '';
        document.getElementById('customerCpf').value = '';
        document.getElementById('customerCep').value = '';
        document.getElementById('customerAddress').value = '';
        document.getElementById('frete').value = '0';
        document.getElementById('paymentMethod').value = '';
        document.getElementById('creditInstallments').value = '';
        document.getElementById('creditFinalTotal').value = '';
        document.getElementById('nfRequested').checked = false;
        await loadProducts();
        await loadSavedCustomers();
        const sale = await apiCall('/api/sales/' + result.sale_id);
        lastSale = sale;
        showReceiptModal(sale);
    } catch (error) {
        // A network failure (not a validation error) queues the sale for later sync.
        if (isNetworkError(error)) {
            queueSale(body);
            resetCheckoutAfterSale();
            showToast('تعذّر الاتصال بالخادم. تم حفظ البيع محلياً للمزامنة لاحقاً.', 'success');
        } else {
            showToast(error.message, 'error');
        }
    } finally {
        saleSubmitting = false;
        if (confirmButton) confirmButton.disabled = false;
    }
}

function isNetworkError(error) {
    const msg = String(error && error.message || '');
    return msg.includes('Failed to fetch') || msg.includes('NetworkError') || msg.includes('Load failed');
}

function resetCheckoutAfterSale() {
    cart = [];
    updateCartBar();
    document.getElementById('checkoutModal').classList.remove('active');
    ['customerName', 'customerPhone', 'customerCpf', 'customerCep', 'customerAddress'].forEach(id => {
        const el = document.getElementById(id); if (el) el.value = '';
    });
    document.getElementById('frete').value = '0';
    document.getElementById('paymentMethod').value = '';
    document.getElementById('creditInstallments').value = '';
    document.getElementById('creditFinalTotal').value = '';
    document.getElementById('nfRequested').checked = false;
}

// --- Offline sale queue --------------------------------------------------
function loadPendingSales() {
    try {
        const raw = localStorage.getItem('samtechPendingSales');
        return raw ? JSON.parse(raw) : [];
    } catch (_) { return []; }
}

function savePendingSales(list) {
    try { localStorage.setItem('samtechPendingSales', JSON.stringify(list)); } catch (_) {}
    updateSyncBadge();
}

function queueSale(body) {
    const list = loadPendingSales();
    list.push({
        client_sale_id: (crypto.randomUUID && crypto.randomUUID()) || ('cs-' + Date.now() + '-' + Math.random().toString(16).slice(2)),
        body,
        created_at: new Date().toISOString()
    });
    savePendingSales(list);
}

async function syncPendingSales() {
    const list = loadPendingSales();
    if (!list.length) { showToast('لا توجد مبيعات بانتظار المزامنة.'); return; }
    if (navigator.onLine === false) { showToast('لا يوجد اتصال بالشبكة بعد.', 'error'); return; }
    const syncButton = document.getElementById('syncNowBtn');
    if (syncButton) syncButton.disabled = true;
    let synced = 0;
    const failed = [];
    try {
        for (const entry of list) {
            try {
                await apiCall('/api/sales', 'POST', { ...entry.body, client_sale_id: entry.client_sale_id });
                synced++;
            } catch (e) {
                if (isNetworkError(e)) { failed.push(entry); continue; }
                // Validation/auth error: keep in a failed list for the seller.
                failed.push({ ...entry, sync_error: e.message });
            }
        }
        savePendingSales(failed);
        if (synced) {
            showToast(`تمت مزامنة ${synced} بيع.`, 'success');
            await loadProducts();
            await loadSavedCustomers();
        }
        if (failed.length && synced === 0 && !isNetworkError(failed[0].sync_error ? new Error(failed[0].sync_error) : new Error())) {
            showToast('تعذّرت مزامنة بعض المبيعات: ' + (failed[0].sync_error || 'تحقق من الاتصال'), 'error');
        }
    } finally {
        if (syncButton) syncButton.disabled = false;
        updateSyncBadge();
    }
}

function updateSyncBadge() {
    const badge = document.getElementById('syncBadge');
    if (!badge) return;
    const count = loadPendingSales().length;
    badge.textContent = String(count);
    badge.classList.toggle('visible', count > 0);
}


async function openSalesHistory() {
    const modal = document.getElementById('salesHistoryModal');
    if (modal) {
        modal.classList.add('active');
        modal.style.cssText =
            'display:flex !important;position:fixed !important;inset:0 !important;' +
            'width:100vw !important;height:100vh !important;max-width:none !important;max-height:none !important;' +
            'align-items:center !important;justify-content:center !important;padding:16px !important;' +
            'background:rgba(0,0,0,.5) !important;z-index:99999 !important;';
        const box = modal.querySelector('.modal');
        if (box) {
            box.style.cssText =
                'display:block !important;width:calc(100vw - 32px) !important;max-width:600px !important;' +
                'max-height:90vh !important;overflow-y:auto !important;margin:0 auto !important;' +
                'background:#fff !important;border-radius:16px !important;padding:24px !important;';
        }
    }
    try {
        const sales = await apiCall('/api/sales/my-sales');
        const list = document.getElementById('salesHistoryList');
        if (!sales.length) {
            list.innerHTML = `<p style="text-align:center;color:#999;padding:30px">${t('no_sales_history')}</p>`;
        } else {
            list.innerHTML = sales.map(sale => {
                const orderNumber = sale.order_number || `ST-${String(sale.id).padStart(6, '0')}`;
                const cancelled = sale.status === 'cancelled';
                return `
                    <button type="button" onclick="openHistorySale(${sale.id})"
                        style="width:100%;text-align:start;background:#fff;border:1px solid var(--border);border-radius:10px;padding:12px;margin-bottom:8px;font-family:inherit;color:var(--text);cursor:pointer">
                        <strong>${orderNumber}</strong>
                        ${cancelled ? `<span style="float:inline-end;color:#E53935">${t('cancelled')}</span>` : ''}
                        <div style="display:flex;justify-content:space-between;margin-top:6px;font-size:13px;color:#7A6A5F">
                            <span>${new Date(sale.created_at).toLocaleString()}</span>
                            <strong>R$ ${Number(sale.total).toFixed(2)}</strong>
                        </div>
                        <div style="margin-top:4px;font-size:12px;color:#7A6A5F">${sale.total_items || 0} ${t('items')}</div>
                    </button>
                `;
            }).join('');
        }
        document.getElementById('salesHistoryModal').classList.add('active');
    } catch (e) { showToast(e.message, 'error'); }
}

function closeSalesHistory() {
    const modal = document.getElementById('salesHistoryModal');
    modal.classList.remove('active');
    modal.removeAttribute('style');
    modal.querySelector('.modal')?.removeAttribute('style');
}

async function backToSalesHistory() {
    document.getElementById('receiptModal').classList.remove('active');
    lastSale = null;
    await openSalesHistory();
}

async function openHistorySale(saleId) {
    try {
        const sale = await apiCall('/api/sales/' + saleId);
        lastSale = sale;
        closeSalesHistory();
        showReceiptModal(sale);
    } catch (e) { showToast(e.message, 'error'); }
}

function formatPhoneForWhatsApp(phone) {
    if (!phone) return '';
    let digits = phone.replace(/\D/g, '');
    if (digits.length >= 10 && digits.length <= 11) {
        digits = '55' + digits;
    }
    return digits;
}

function buildReceiptHTML(sale) {
    const paymentLabels = { dinheiro: 'Dinheiro', cartao: 'Crédito', pix: 'PIX' };
    const saleTypeLabel = sale.sale_type === 'atacado' ? 'Atacado' : 'Varejo';
    const orderNumber = sale.order_number || `ST-${String(sale.id).padStart(6, '0')}`;
    const installments = sale.payment_method === 'cartao'
        ? Math.min(12, Math.max(1, Number(sale.credit_installments) || 1))
        : 1;
    const installmentValue = installments > 1 ? (sale.total / installments) : 0;
    const productsSubtotal = sale.items.reduce((sum, item) => sum + item.subtotal, 0);
    const creditFeeAmount = Number(sale.credit_fee_amount) || 0;
    return `
        <h2>${escapeHtml(storeName)}</h2>
        <p class="receipt-sub">${t('order_number')}: ${orderNumber}</p>
        <hr>
        <div class="receipt-row"><span>Data:</span><span>${new Date(sale.created_at).toLocaleString()}</span></div>
        <div class="receipt-row"><span>Tipo:</span><span>${saleTypeLabel}</span></div>
        ${sale.customer_name ? `<div class="receipt-row"><span>Cliente:</span><span>${sale.customer_name}</span></div>` : ''}
        ${sale.customer_cpf ? `<div class="receipt-row"><span>CPF:</span><span>${sale.customer_cpf}</span></div>` : ''}
        ${sale.customer_phone ? `<div class="receipt-row"><span>Telefone:</span><span>${sale.customer_phone}</span></div>` : ''}
        ${sale.customer_cep ? `<div class="receipt-row"><span>CEP:</span><span>${sale.customer_cep}</span></div>` : ''}
        ${sale.customer_address ? `<div class="receipt-row"><span>Endereço:</span><span>${sale.customer_address}</span></div>` : ''}
        <hr>
        ${sale.items.map(item => `
            <div class="receipt-item">
                <div class="receipt-item-name">${item.product_name}</div>
                <div class="receipt-item-detail">
                    <span>${item.quantity} x R$ ${item.unit_price.toFixed(2)}</span>
                    <span>R$ ${item.subtotal.toFixed(2)}</span>
                </div>
                ${item.discount_percent > 0.01 ? `<div style="text-align:end;color:#E53935;font-size:12px">${t('discount')}: ${item.discount_percent.toFixed(1)}%</div>` : ''}
            </div>
        `).join('')}
        <hr>
        <div class="receipt-row"><span>Subtotal:</span><span>R$ ${productsSubtotal.toFixed(2)}</span></div>
        ${Number(sale.discount_amount) > 0 ? `<div class="receipt-row" style="color:#267244"><span>${t('discount')}:</span><span>- R$ ${Number(sale.discount_amount).toFixed(2)}</span></div>` : ''}
        ${creditFeeAmount > 0 ? `<div class="receipt-row"><span>Taxa da máquina:</span><span>R$ ${creditFeeAmount.toFixed(2)}</span></div>` : ''}
        <div class="receipt-row"><span>Frete:</span><span>R$ ${(sale.frete || 0).toFixed(2)}</span></div>
        <div class="receipt-total"><span>TOTAL:</span><span>R$ ${sale.total.toFixed(2)}</span></div>
        <hr>
        <div class="receipt-row"><span>Pagamento:</span><span>${paymentLabels[sale.payment_method] || sale.payment_method || '-'}</span></div>
        ${installments > 1 ? `<div class="receipt-row"><span>${t('credit_installments')}:</span><span>${installments}x R$ ${installmentValue.toFixed(2)}</span></div>` : ''}
        ${sale.credit_fee_notice ? `<div class="receipt-row" style="color:#7A5A00"><span>${t('machine_fee_notice')}</span></div>` : ''}
        <hr>
        <p style="text-align:center;font-size:12px;color:#666;margin-top:8px">Obrigado pela preferência! 🙏</p>
    `;
}

function showReceiptModal(sale) {
    document.getElementById('receiptPaper').innerHTML = buildReceiptHTML(sale);
    document.getElementById('receiptModal').classList.add('active');
}

function closeReceiptAndReset() {
    document.getElementById('receiptModal').classList.remove('active');
    lastSale = null;
    document.getElementById('customerName').value = '';
    document.getElementById('customerPhone').value = '';
    document.getElementById('customerCpf').value = '';
    document.getElementById('customerCep').value = '';
    document.getElementById('customerAddress').value = '';
    document.getElementById('frete').value = '0';
    document.getElementById('paymentMethod').value = '';
    document.getElementById('creditInstallments').value = '';
    document.getElementById('creditFinalTotal').value = '';
    toggleCreditInstallments();
    document.getElementById('nfRequested').checked = false;
}

function printReceiptFromModal() {
    if (!lastSale) return;
    const orderNumber = lastSale.order_number || `ST-${String(lastSale.id).padStart(6, '0')}`;
    const w = window.open('', '_blank', 'width=400,height=700');
    w.document.write(`
        <html><head><title>${escapeHtml(storeName)} - ${orderNumber}</title>
        <style>
            body { font-family: 'Courier New', monospace; padding: 20px; font-size: 13px; max-width: 350px; margin: 0 auto; color: #000; }
            body::before { content: "SamTech"; position: fixed; top: 50%; left: 50%; width: 100%; text-align: center; transform: translate(-50%, -50%) rotate(-18deg); color: rgba(139,94,60,.08); font: 800 clamp(28px, 10vw, 42px)/1 Arial,sans-serif; letter-spacing: .04em; white-space: nowrap; pointer-events: none; z-index: 0; }
            body > * { position: relative; z-index: 1; }
            h2 { text-align: center; font-size: 18px; margin-bottom: 4px; }
            .receipt-sub { text-align: center; font-size: 11px; margin-bottom: 8px; }
            hr { border: none; border-top: 1px dashed #000; margin: 8px 0; }
            .receipt-row { display: flex; justify-content: space-between; margin: 3px 0; }
            .receipt-total { display: flex; justify-content: space-between; font-size: 15px; font-weight: 700; margin-top: 6px; }
            .receipt-item { margin: 6px 0; }
            .receipt-item-name { font-weight: 600; }
            .receipt-item-detail { display: flex; justify-content: space-between; font-size: 12px; padding-inline-start: 12px; }
        </style>
        </head><body>${buildReceiptHTML(lastSale)}</body></html>
    `);
    w.document.close();
    w.focus();
    setTimeout(() => { w.print(); }, 300);
}

function shareWhatsApp() {
    if (!lastSale) return;
    const paymentLabels = { dinheiro: 'Dinheiro', cartao: 'Crédito', pix: 'PIX' };
    const saleTypeLabel = lastSale.sale_type === 'atacado' ? 'Atacado' : 'Varejo';
    
    const orderNumber = lastSale.order_number || `ST-${String(lastSale.id).padStart(6, '0')}`;
    let text = `🧾 *${storeName}* - ${t('order_number')}: ${orderNumber}\n`;
    text += `📅 ${new Date(lastSale.created_at).toLocaleString()}\n\n`;
    text += `🏷️ Tipo: ${saleTypeLabel}\n`;
    
    if (lastSale.customer_name) text += `👤 *Cliente:* ${lastSale.customer_name}\n`;
    if (lastSale.customer_cpf) text += `📄 CPF: ${lastSale.customer_cpf}\n`;
    if (lastSale.customer_phone) text += `📞 Telefone: ${lastSale.customer_phone}\n`;
    if (lastSale.customer_cep) text += `📮 CEP: ${lastSale.customer_cep}\n`;
    if (lastSale.customer_address) text += `🏠 Endereço: ${lastSale.customer_address}\n`;
    text += `\n📦 *Produtos:*\n`;
    
    lastSale.items.forEach(item => {
        text += `• ${item.product_name} - ${item.quantity}x R$ ${item.unit_price.toFixed(2)} = R$ ${item.subtotal.toFixed(2)}\n`;
        if (item.discount_percent > 0.01) {
            text += `  Desconto: ${item.discount_percent.toFixed(1)}%\n`;
        }
    });
    
    const productsSubtotal = lastSale.items.reduce((sum, item) => sum + item.subtotal, 0);
    text += `\n💵 Subtotal: R$ ${productsSubtotal.toFixed(2)}\n`;
    if (Number(lastSale.discount_amount) > 0) text += `🏷️ ${t('discount')}: - R$ ${Number(lastSale.discount_amount).toFixed(2)}\n`;
    if (Number(lastSale.credit_fee_amount) > 0) {
        text += `💳 Taxa da máquina: R$ ${Number(lastSale.credit_fee_amount).toFixed(2)}\n`;
    }
    if (lastSale.frete && lastSale.frete > 0) {
        text += `🚚 Frete: R$ ${lastSale.frete.toFixed(2)}\n`;
    }
    text += `━━━━━━━━━━━━\n`;
    text += `💰 *TOTAL: R$ ${lastSale.total.toFixed(2)}*\n`;
    text += `━━━━━━━━━━━━\n\n`;
    text += `💳 Pagamento: ${paymentLabels[lastSale.payment_method] || lastSale.payment_method || '-'}\n\n`;
    if (lastSale.payment_method === 'cartao') {
        const installments = Math.min(12, Math.max(1, Number(lastSale.credit_installments) || 1));
        if (installments > 1) {
            text += `💳 ${t('credit_installments')}: ${installments}x R$ ${(lastSale.total / installments).toFixed(2)}\n\n`;
        }
        text += `⚠️ ${t('machine_fee_notice')}\n\n`;
    }
    text += `Obrigado pela preferência! 🙏`;
    
    const phone = formatPhoneForWhatsApp(lastSale.customer_phone);
    const url = phone 
        ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}`
        : `https://wa.me/?text=${encodeURIComponent(text)}`;
    
    window.open(url, '_blank');
}

document.getElementById('searchInput').addEventListener('input', (e) => {
    const q = e.target.value.toLowerCase();
    const filtered = products.filter(p => 
        p.name.toLowerCase().includes(q) || (p.brand || '').toLowerCase().includes(q) || String(p.barcode || '').toLowerCase().includes(q)
    );
    renderProducts(filtered);
    const exactBarcode = allProducts.find(p => String(p.barcode || '').toLowerCase() === q && q.length > 0);
    if (exactBarcode) {
        addToCart(exactBarcode.id);
        e.target.value = '';
        renderProducts(products);
    }
});

document.addEventListener('DOMContentLoaded', () => {
    buildKeypad();
    updatePinDots();
    updateSyncBadge();
    document.getElementById('syncNowBtn')?.addEventListener('click', syncPendingSales);
    window.addEventListener('online', syncPendingSales);
    document.addEventListener('click', (event) => {
        const menu = document.getElementById('sellerMenu');
        const trigger = document.getElementById('sellerMenuTrigger');
        if (menu?.classList.contains('open') && !menu.contains(event.target) && !trigger.contains(event.target)) toggleSellerMenu(true);
    });
    document.getElementById('historyBarBtn')?.addEventListener('click', (event) => {
        event.preventDefault();
        openSalesHistory();
    });
});
