let token = null;
let sellerInfo = null;
let products = [];
let allProducts = [];
let cart = [];
let pinBuffer = '';
let lastSale = null;

function showToast(msg, type = 'success') {
    const toast = document.getElementById('toast');
    toast.textContent = msg;
    toast.className = 'toast show ' + type;
    setTimeout(() => toast.className = 'toast', 2500);
}

async function apiCall(path, method = 'GET', body = null) {
    const opts = { method, headers: { 'Content-Type': 'application/json' } };
    if (token) opts.headers['Authorization'] = 'Bearer ' + token;
    if (body) opts.body = JSON.stringify(body);
    const res = await fetch(path, opts);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error');
    return data;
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
    else if (pinBuffer.length < 4) pinBuffer += key;
    updatePinDots();
    if (pinBuffer.length === 4) setTimeout(loginWithPin, 200);
}

function updatePinDots() {
    document.querySelectorAll('.pin-dot').forEach((dot, i) => {
        dot.classList.toggle('filled', i < pinBuffer.length);
    });
}

async function loginWithPin() {
    try {
        const data = await apiCall('/api/auth/seller-login', 'POST', { pin: pinBuffer });
        token = data.token;
        sellerInfo = data.user;
        document.getElementById('sellerName').textContent = sellerInfo.name;
        
        if (data.user.language) {
            localStorage.setItem('language', data.user.language);
            await loadLanguage(data.user.language);
        }
        
        document.getElementById('pinScreen').style.display = 'none';
        document.getElementById('sellerApp').classList.add('active');
        await loadProducts();
    } catch (e) {
        showToast(t('wrong_pin'), 'error');
        pinBuffer = '';
        updatePinDots();
    }
}

function logout() {
    token = null; sellerInfo = null; cart = []; pinBuffer = '';
    updatePinDots();
    document.getElementById('pinScreen').style.display = 'flex';
    document.getElementById('sellerApp').classList.remove('active');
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
        renderProducts(products);
    } catch (e) { showToast(e.message, 'error'); }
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
                    <div class="product-price">R$ ${(p.price_sell || 0).toFixed(2)}</div>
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
        document.querySelectorAll('#checkoutModal .form-group').forEach(el => el.style.display = 'none');
        document.querySelectorAll('#checkoutModal .modal-actions').forEach(el => el.style.display = 'none');
        
        const list = document.getElementById('cartItemsList');
        list.innerHTML = kids.map(k => `
            <div class="cart-item" onclick="addToCart(${k.id}); backToCart();">
                <div style="flex:1">
                    <strong>${k.name}</strong><br>
                    <small>${k.quantity_full || 0} ${t('available')}</small>
                </div>
                <div class="product-price">R$ ${(k.price_sell || 0).toFixed(2)}</div>
            </div>
        `).join('');
        
        document.getElementById('checkoutModal').classList.add('active');
    } catch (e) { showToast(e.message, 'error'); }
}

function addToCart(productId) {
    const product = allProducts.find(p => p.id === productId);
    if (!product) return;
    const existing = cart.find(i => i.product_id === productId);
    if (existing) {
        if (existing.quantity >= product.quantity_full) { showToast(t('no_stock'), 'error'); return; }
        existing.quantity++;
    } else {
        cart.push({
            product_id: productId,
            name: product.name,
            unit_price: product.price_sell,
            quantity: 1,
            max: product.quantity_full
        });
    }
    updateCartBar();
    showToast(t('added') + ': ' + product.name);
}

function updateCartBar() {
    const bar = document.getElementById('cartBar');
    if (cart.length === 0) { bar.style.display = 'none'; return; }
    bar.style.display = 'flex';
    const total = cart.reduce((s, i) => s + i.unit_price * i.quantity, 0);
    document.getElementById('cartTotal').textContent = 'R$ ' + total.toFixed(2);
}

function openCheckout() {
    if (cart.length === 0) return;
    
    // وضع عرض السلة
    document.getElementById('checkoutTitle').textContent = t('checkout');
    document.getElementById('addProductBtn').style.display = 'inline-block';
    document.getElementById('backBtn').style.display = 'none';
    document.querySelectorAll('#checkoutModal .form-group').forEach(el => el.style.display = 'block');
    document.querySelectorAll('#checkoutModal .modal-actions').forEach(el => el.style.display = 'flex');
    
    const list = document.getElementById('cartItemsList');
    list.innerHTML = cart.map((item, idx) => `
        <div class="cart-item">
            <div style="flex:1">
                <strong>${item.name}</strong><br>
                <small>R$ ${item.unit_price.toFixed(2)}</small>
            </div>
            <div class="qty-controls">
                <button class="qty-btn" onclick="changeQty(${idx}, -1)">−</button>
                <span style="min-width:24px;text-align:center;font-weight:600">${item.quantity}</span>
                <button class="qty-btn" onclick="changeQty(${idx}, 1)">+</button>
                <button class="qty-btn" style="background:var(--danger);color:white;border-color:var(--danger);font-size:14px;font-weight:700" onclick="removeItem(${idx})">✕</button>
            </div>
        </div>
    `).join('');
    document.getElementById('checkoutModal').classList.add('active');
}

function continueShopping() {
    // إغلاق النافذة للعودة لتصفح المنتجات (السلة محفوظة)
    document.getElementById('checkoutModal').classList.remove('active');
    updateCartBar();
}

function backToCart() {
    // العودة إلى عرض السلة من عرض الأنواع الفرعية
    if (cart.length > 0) {
        openCheckout();
    } else {
        document.getElementById('checkoutModal').classList.remove('active');
    }
}

function cancelCheckout() {
    // إغلاق النافذة (السلة محفوظة، يمكن للبائع إعادة الفتح من شريط السلة)
    document.getElementById('checkoutModal').classList.remove('active');
    updateCartBar();
}

function removeItem(idx) {
    cart.splice(idx, 1);
    updateCartBar();
    if (cart.length === 0) {
        document.getElementById('checkoutModal').classList.remove('active');
    } else {
        openCheckout();
    }
}

function changeQty(idx, delta) {
    const item = cart[idx];
    const newQty = item.quantity + delta;
    if (newQty <= 0) {
        removeItem(idx);
        return;
    } else if (newQty > item.max) {
        showToast(t('no_stock'), 'error');
        return;
    } else {
        item.quantity = newQty;
    }
    updateCartBar();
    openCheckout();
}

async function confirmSale() {
    const frete = parseFloat(document.getElementById('frete').value) || 0;
    const body = {
        customer_name: document.getElementById('customerName').value,
        customer_phone: document.getElementById('customerPhone').value,
        customer_cpf: document.getElementById('customerCpf').value,
        customer_cep: document.getElementById('customerCep').value,
        customer_address: document.getElementById('customerAddress').value,
        frete: frete,
        payment_method: document.getElementById('paymentMethod').value,
        nf_requested: document.getElementById('nfRequested').checked,
        items: cart.map(i => ({ product_id: i.product_id, quantity: i.quantity, unit_price: i.unit_price }))
    };
    try {
        const result = await apiCall('/api/sales', 'POST', body);
        cart = [];
        updateCartBar();
        document.getElementById('checkoutModal').classList.remove('active');
        await loadProducts();
        
        const sale = await apiCall('/api/sales/' + result.sale_id);
        lastSale = sale;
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
    const paymentLabels = { dinheiro: 'Dinheiro', cartao: 'Cartão', pix: 'PIX' };
    return `
        <h2>SamTech</h2>
        <p class="receipt-sub">Recibo #${sale.id}</p>
        <hr>
        <div class="receipt-row"><span>Data:</span><span>${new Date(sale.created_at).toLocaleString()}</span></div>
        ${sale.customer_name ? `<div class="receipt-row"><span>Cliente:</span><span>${sale.customer_name}</span></div>` : ''}
        ${sale.customer_cpf ? `<div class="receipt-row"><span>CPF:</span><span>${sale.customer_cpf}</span></div>` : ''}
        ${sale.customer_phone ? `<div class="receipt-row"><span>Telefone:</span><span>${sale.customer_phone}</span></div>` : ''}
        <hr>
        ${sale.items.map(item => `
            <div class="receipt-item">
                <div class="receipt-item-name">${item.product_name}</div>
                <div class="receipt-item-detail">
                    <span>${item.quantity} x R$ ${item.unit_price.toFixed(2)}</span>
                    <span>R$ ${item.subtotal.toFixed(2)}</span>
                </div>
            </div>
        `).join('')}
        <hr>
        <div class="receipt-row"><span>Subtotal:</span><span>R$ ${(sale.total - (sale.frete || 0)).toFixed(2)}</span></div>
        <div class="receipt-row"><span>Frete:</span><span>R$ ${(sale.frete || 0).toFixed(2)}</span></div>
        <div class="receipt-total"><span>TOTAL:</span><span>R$ ${sale.total.toFixed(2)}</span></div>
        <hr>
        <div class="receipt-row"><span>Pagamento:</span><span>${paymentLabels[sale.payment_method] || sale.payment_method || '-'}</span></div>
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
    document.getElementById('paymentMethod').value = 'dinheiro';
    document.getElementById('nfRequested').checked = false;
}

function printReceiptFromModal() {
    if (!lastSale) return;
    const w = window.open('', '_blank', 'width=400,height=700');
    w.document.write(`
        <html><head><title>Recibo #${lastSale.id}</title>
        <style>
            body { font-family: 'Courier New', monospace; padding: 20px; font-size: 13px; max-width: 350px; margin: 0 auto; color: #000; }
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
    const paymentLabels = { dinheiro: 'Dinheiro', cartao: 'Cartão', pix: 'PIX' };
    
    let text = `🧾 *SamTech* - Recibo #${lastSale.id}\n`;
    text += `📅 ${new Date(lastSale.created_at).toLocaleString()}\n\n`;
    
    if (lastSale.customer_name) text += `👤 *Cliente:* ${lastSale.customer_name}\n`;
    if (lastSale.customer_cpf) text += `📄 CPF: ${lastSale.customer_cpf}\n`;
    text += `\n📦 *Produtos:*\n`;
    
    lastSale.items.forEach(item => {
        text += `• ${item.product_name} - ${item.quantity}x R$ ${item.unit_price.toFixed(2)} = R$ ${item.subtotal.toFixed(2)}\n`;
    });
    
    text += `\n💵 Subtotal: R$ ${(lastSale.total - (lastSale.frete || 0)).toFixed(2)}\n`;
    if (lastSale.frete && lastSale.frete > 0) {
        text += `🚚 Frete: R$ ${lastSale.frete.toFixed(2)}\n`;
    }
    text += `━━━━━━━━━━━━\n`;
    text += `💰 *TOTAL: R$ ${lastSale.total.toFixed(2)}*\n`;
    text += `━━━━━━━━━━━━\n\n`;
    text += `💳 Pagamento: ${paymentLabels[lastSale.payment_method] || lastSale.payment_method || '-'}\n\n`;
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
        p.name.toLowerCase().includes(q) || (p.brand || '').toLowerCase().includes(q)
    );
    renderProducts(filtered);
});

document.addEventListener('DOMContentLoaded', () => {
    buildKeypad();
    updatePinDots();
});