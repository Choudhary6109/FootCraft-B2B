// ==========================================
// 0. API & EMAILJS CONFIGURATION
// ==========================================
const API_BASE_URL = ['localhost', '127.0.0.1'].includes(window.location.hostname) ? 'http://localhost:3000' : '';
const EMAILJS_SERVICE_ID = 'service_ig3tkrr';
const EMAILJS_TEMPLATE_ID = 'template_9pcb606';

// ==========================================
// 1. PRODUCT CATALOG & MODAL DATA
// ==========================================
const productCatalogData = {};
let currentModalImages = [];
let currentModalImgIndex = 0;

async function loadStorefrontProducts() {
    const grid = document.getElementById('productGrid');
    const skuSelect = document.getElementById('shoeSku');
    if (!grid && !skuSelect) return;

    try {
        const res = await fetch(`${API_BASE_URL}/api/products`);
        const json = await res.json();
        const products = json.data || [];

        if (products.length === 0) return;

        if (grid) {
            grid.innerHTML = '';
        }

        const multiOpt = skuSelect ? skuSelect.querySelector('option[data-type="multi-quote"]') : null;
        if (skuSelect) {
            skuSelect.innerHTML = '<option value="">Select Shoe Style</option>';
            if (multiOpt) skuSelect.prepend(multiOpt);
        }

        products.forEach(prod => {
            const sellerEmail = (prod.seller_email || '').trim().toLowerCase();
            const availableCases = prod.available_cases !== null && prod.available_cases !== undefined
                ? parseInt(prod.available_cases, 10)
                : 100;

            let parsedImages = [prod.image_url];
            if (prod.images_json) {
                try {
                    const arr = JSON.parse(prod.images_json);
                    if (Array.isArray(arr) && arr.length > 0) {
                        parsedImages = arr;
                    }
                } catch (e) {
                    console.warn('Could not parse images_json for', prod.sku, e);
                }
            }

            productCatalogData[prod.title] = {
                supplier: prod.supplier,
                sku: prod.sku,
                unitPrice: prod.tier1_price,
                availableCases: availableCases,
                sellerEmail: sellerEmail,
                images: parsedImages,
                videoUrl: prod.video_url || null,
                specs: prod.specs,
                reviews: [
                    { buyer: 'Verified B2B Buyer', rating: '★★★★★', comment: 'Factory-verified quality and prompt carton dispatch.' }
                ]
            };

            if (grid) {
                const safeTitle = prod.title.replace(/'/g, "\\'");
                const safePrimaryImg = parsedImages[0].replace(/'/g, "\\'");
                const mediaBadge = prod.video_url
                    ? `<span style="position:absolute; bottom:8px; right:8px; background:rgba(0,0,0,0.75); color:#fff; font-size:0.72rem; padding:3px 8px; border-radius:4px;"><i class="fa-solid fa-video"></i> 4-Sided Video + ${parsedImages.length} Photos</span>`
                    : `<span style="position:absolute; bottom:8px; right:8px; background:rgba(0,0,0,0.65); color:#fff; font-size:0.72rem; padding:3px 8px; border-radius:4px;"><i class="fa-regular fa-images"></i> ${parsedImages.length} Photos</span>`;

                const stockLabel = availableCases > 0
                    ? `<span style="display:inline-block; font-size:0.78rem; font-weight:600; color:#047857; margin-bottom:6px;"><i class="fa-solid fa-boxes-stacked"></i> ${availableCases} Cases in Stock</span>`
                    : `<span style="display:inline-block; font-size:0.78rem; font-weight:600; color:#dc2626; margin-bottom:6px;"><i class="fa-solid fa-circle-xmark"></i> Out of Stock</span>`;

                const buttonMarkup = availableCases > 0
                    ? `<button class="add-to-quote-btn" onclick="addToQuote('${safeTitle}', ${prod.tier1_price}, '${safePrimaryImg}')">+ Add Case To Order</button>`
                    : `<button class="add-to-quote-btn" disabled style="opacity:0.55; cursor:not-allowed;">Out of Stock</button>`;

                const article = document.createElement('article');
                article.className = 'product-card';
                article.setAttribute('data-title', `${prod.title} ${prod.category} ${prod.supplier} ${prod.sku}`.toLowerCase());

                article.innerHTML = `
                    <div class="product-image" onclick="openProductModal('${safeTitle}')" style="cursor: pointer; position: relative;">
                        <span class="moq-badge">MOQ: ${prod.moq_cases} Case${prod.moq_cases > 1 ? 's' : ''} (${prod.moq_cases * 12} Pairs)</span>
                        <img src="${parsedImages[0]}" alt="${prod.title}">
                        ${mediaBadge}
                    </div>
                    <div class="product-info">
                        <span class="supplier-tag"><i class="fa-solid fa-circle-check"></i> ${prod.supplier}</span>
                        <h3 class="product-title">${prod.title}</h3>
                        ${stockLabel}
                        
                        <div class="tier-pricing-box">
                            <div class="tier-row active"><span>${prod.tier1_range}:</span> <span>₹${prod.tier1_price} / pair</span></div>
                            <div class="tier-row"><span>${prod.tier2_range}:</span> <span>₹${prod.tier2_price} / pair</span></div>
                            <div class="tier-row"><span>${prod.tier3_range}:</span> <span>₹${prod.tier3_price} / pair</span></div>
                        </div>
                        ${buttonMarkup}
                    </div>
                `;
                grid.appendChild(article);
            }

            if (skuSelect && availableCases > 0) {
                const opt = document.createElement('option');
                opt.value = prod.sku;
                opt.text = `${prod.title} (${prod.sku})`;
                opt.setAttribute('data-seller-email', sellerEmail);
                opt.setAttribute('data-unit-price', prod.tier1_price);
                skuSelect.appendChild(opt);
            }
        });
    } catch (err) {
        console.error('Failed to fetch dynamic catalog:', err);
    }
}

// ==========================================
// 2. QUOTE STORAGE & CART BADGE
// ==========================================
function getStoredQuotes() {
    return JSON.parse(localStorage.getItem('quoteItems')) || [];
}

function saveStoredQuotes(items) {
    localStorage.setItem('quoteItems', JSON.stringify(items));
    refreshCartBadge();
}

function refreshCartBadge() {
    const items = getStoredQuotes();
    const totalCases = items.reduce((sum, item) => sum + (item.cases || 0), 0);
    const badge = document.getElementById('cartCount');
    if (badge) {
        badge.innerText = totalCases;
    }
}

function openCartAlert() {
    window.location.href = 'quotes.html';
}

// ==========================================
// 3. SEARCH & SIDEBAR FILTERING
// ==========================================
function filterProducts() {
    const searchInput = document.getElementById('searchInput');
    const query = searchInput ? searchInput.value.toLowerCase() : '';
    const cards = document.querySelectorAll('.product-card');

    cards.forEach(card => {
        const title = (card.getAttribute('data-title') || '').toLowerCase();
        const cardText = card.innerText.toLowerCase();
        if (title.includes(query) || cardText.includes(query)) {
            card.style.display = 'block';
        } else {
            card.style.display = 'none';
        }
    });
}

// ==========================================
// 4. ADD TO QUOTE (STAYS ON CATALOG PAGE)
// ==========================================
function showQuoteAddedToast(message) {
    let toast = document.getElementById('quoteAddedToast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'quoteAddedToast';
        toast.style.cssText = 'position:fixed; bottom:24px; right:24px; background:#111827; color:#fff; padding:12px 18px; border-radius:8px; font-size:0.88rem; font-weight:600; box-shadow:0 8px 24px rgba(0,0,0,0.2); z-index:2000; display:flex; align-items:center; gap:10px;';
        document.body.appendChild(toast);
    }
    toast.innerHTML = `<i class="fa-solid fa-circle-check" style="color:#22c55e;"></i> <span>${message}</span> <a href="quotes.html" style="color:#fbbf24; text-decoration:underline; margin-left:6px;">View Quote &rarr;</a>`;
    toast.style.display = 'flex';
    clearTimeout(toast._hideTimer);
    toast._hideTimer = setTimeout(() => {
        toast.style.display = 'none';
    }, 3200);
}

function addToQuote(productName, unitPrice, imagePath) {
    const productMeta = productCatalogData[productName];
    const resolvedPrice = unitPrice || (productMeta ? productMeta.unitPrice : 280);
    const resolvedImg = imagePath || (productMeta ? productMeta.images[0] : 'images/sports_running_shoes.jpg');
    const resolvedSeller = productMeta ? productMeta.sellerEmail : '';

    let items = getStoredQuotes();
    const casePrice = resolvedPrice * 12;

    const existingIndex = items.findIndex(item => item.name === productName);
    if (existingIndex > -1) {
        items[existingIndex].cases += 1;
        items[existingIndex].sellerEmail = resolvedSeller;
    } else {
        items.push({
            name: productName,
            pricePerCase: casePrice,
            cases: 1,
            img: resolvedImg,
            sellerEmail: resolvedSeller
        });
    }

    saveStoredQuotes(items);
    syncDropdownWithItem(productName);
    showQuoteAddedToast(`Added 1 Case of ${productName} to Quote`);
}

function syncDropdownWithItem(productName) {
    const skuSelect = document.getElementById('shoeSku');
    if (!skuSelect) return;

    const query = productName.toLowerCase();
    for (let i = 0; i < skuSelect.options.length; i++) {
        const optText = skuSelect.options[i].text.toLowerCase();
        if (optText.includes(query)) {
            skuSelect.selectedIndex = i;
            return;
        }
    }
}

// ==========================================
// 5. PRODUCT LIGHTBOX MODAL (GALLERY + 4-SIDED VIDEO)
// ==========================================
function openProductModal(productName) {
    const product = productCatalogData[productName];
    const modal = document.getElementById('productModal');
    if (!product || !modal) return;

    document.getElementById('modalSupplier').innerHTML = `<i class="fa-solid fa-circle-check"></i> ${product.supplier}`;
    document.getElementById('modalTitle').textContent = productName;
    document.getElementById('modalSku').textContent = `Factory Code: ${product.sku} | Base Rate: ₹${product.unitPrice}/pair | Stock: ${product.availableCases} Cases`;

    const specsElem = document.getElementById('modalSpecsText');
    specsElem.innerHTML = `<p style="margin:0;">${product.specs}</p>`;

    if (product.videoUrl) {
        specsElem.innerHTML += `
            <div style="margin-top: 12px;">
                <strong style="display:block; font-size:0.85rem; margin-bottom:6px; color:#111;">
                    <i class="fa-solid fa-video"></i> 4-Sided Factory Inspection Video
                </strong>
                <video src="${product.videoUrl}" controls muted playsinline style="width:100%; max-height:220px; border-radius:8px; background:#000;"></video>
            </div>
        `;
    }

    currentModalImages = product.images;
    currentModalImgIndex = 0;
    updateModalGalleryDisplay();

    const thumbGrid = document.getElementById('modalThumbnails');
    thumbGrid.innerHTML = '';
    currentModalImages.forEach((src, index) => {
        const img = document.createElement('img');
        img.src = src;
        img.alt = `${productName} angle ${index + 1}`;
        img.className = index === 0 ? 'thumb-img active' : 'thumb-img';
        img.style.width = '56px';
        img.style.height = '56px';
        img.style.objectFit = 'cover';
        img.style.cursor = 'pointer';
        img.onclick = () => {
            currentModalImgIndex = index;
            updateModalGalleryDisplay();
        };
        thumbGrid.appendChild(img);
    });

    const reviewsList = document.getElementById('modalReviewsList');
    reviewsList.innerHTML = '';
    product.reviews.forEach(rev => {
        const div = document.createElement('div');
        div.className = 'review-item';
        div.innerHTML = `
            <div style="display:flex; justify-content:space-between; font-weight:600; font-size:0.85rem;">
                <span>${rev.buyer}</span>
                <span style="color:#f59e0b;">${rev.rating}</span>
            </div>
            <p style="font-size:0.82rem; color:#555; margin-top:4px;">${rev.comment}</p>
        `;
        reviewsList.appendChild(div);
    });

    const addBtn = document.getElementById('modalAddQuoteBtn');
    if (product.availableCases > 0) {
        addBtn.disabled = false;
        addBtn.style.opacity = '1';
        addBtn.onclick = () => {
            addToQuote(productName, product.unitPrice, product.images[0]);
            closeProductModal();
        };
    } else {
        addBtn.disabled = true;
        addBtn.style.opacity = '0.55';
        addBtn.onclick = null;
    }

    modal.style.display = 'flex';
}

function updateModalGalleryDisplay() {
    const mainImg = document.getElementById('modalMainImg');
    if (mainImg && currentModalImages.length > 0) {
        mainImg.src = currentModalImages[currentModalImgIndex];
    }

    const thumbs = document.querySelectorAll('#modalThumbnails .thumb-img');
    thumbs.forEach((thumb, idx) => {
        thumb.classList.toggle('active', idx === currentModalImgIndex);
    });
}

function changeModalImage(step) {
    if (currentModalImages.length <= 1) return;
    currentModalImgIndex = (currentModalImgIndex + step + currentModalImages.length) % currentModalImages.length;
    updateModalGalleryDisplay();
}

function closeProductModal() {
    const modal = document.getElementById('productModal');
    if (modal) {
        const vid = modal.querySelector('video');
        if (vid) vid.pause();
        modal.style.display = 'none';
    }
}

window.addEventListener('click', (event) => {
    const modal = document.getElementById('productModal');
    if (event.target === modal) {
        closeProductModal();
    }
});

// ==========================================
// 6. AUTO-FILL LOGGED-IN BUYER & MULTI-QUOTE PREFILL
// ==========================================
let activeMultiOrderSummary = null;

function prefillLoggedInBuyer() {
    try {
        const buyer = JSON.parse(localStorage.getItem('footcraft_buyer_user') || 'null');
        if (!buyer) return;

        const bizInput = document.getElementById('businessName');
        const phoneInput = document.getElementById('customerPhone');
        const emailInput = document.getElementById('customerEmail');
        const addrInput = document.getElementById('deliveryAddress');
        const latInput = document.getElementById('deliveryLat');
        const lngInput = document.getElementById('deliveryLng');
        const navLink = document.getElementById('navMyOrdersLink');

        if (bizInput && !bizInput.value && buyer.business_name) bizInput.value = buyer.business_name;
        if (phoneInput && !phoneInput.value && buyer.phone) phoneInput.value = buyer.phone;
        if (emailInput && !emailInput.value && buyer.email && !buyer.email.endsWith('@mobile.footcraft.in')) {
            emailInput.value = buyer.email;
        }
        if (addrInput && !addrInput.value && buyer.saved_address) {
            addrInput.value = buyer.saved_address;
        }
        if (buyer.saved_lat && buyer.saved_lng) {
            if (latInput) latInput.value = buyer.saved_lat;
            if (lngInput) lngInput.value = buyer.saved_lng;
            if (deliveryMapInstance && deliveryMapMarker) {
                deliveryMapInstance.setView([buyer.saved_lat, buyer.saved_lng], 15);
                deliveryMapMarker.setLatLng([buyer.saved_lat, buyer.saved_lng]);
            }
        }
        if (navLink) navLink.innerHTML = `<i class="fa-solid fa-truck-fast"></i> My Orders (${buyer.business_name})`;
    } catch (e) {
        console.warn('Buyer prefill skipped:', e);
    }
}

function checkPrefilledMultiOrder() {
    const rawItems = sessionStorage.getItem('bulkOrderItems');
    if (!rawItems) return;

    try {
        const items = JSON.parse(rawItems);
        if (!Array.isArray(items) || items.length === 0) return;

        const alertBox = document.getElementById('multiQuoteAlert');
        const listElem = document.getElementById('multiQuoteList');
        const caseQtyInput = document.getElementById('caseQty');
        const skuSelect = document.getElementById('shoeSku');

        let totalCartons = 0;
        let skuSummaryList = [];

        if (listElem) listElem.innerHTML = '';
        items.forEach(item => {
            totalCartons += item.cases;
            skuSummaryList.push(`${item.name} (${item.cases} Cases)`);

            if (listElem) {
                const li = document.createElement('li');
                li.innerHTML = `<strong>${item.name}</strong>: ${item.cases} Case(s) (12 prs/case)`;
                listElem.appendChild(li);
            }
        });

        if (caseQtyInput) caseQtyInput.value = totalCartons;

        const batchValue = skuSummaryList.join(' + ');
        activeMultiOrderSummary = batchValue;

        if (skuSelect) {
            let multiOption = skuSelect.querySelector('option[data-type="multi-quote"]');
            if (!multiOption) {
                multiOption = document.createElement('option');
                multiOption.setAttribute('data-type', 'multi-quote');
                skuSelect.prepend(multiOption);
            }
            multiOption.value = 'BATCH-MULTI-QUOTE';
            multiOption.text = `[Multiple Items]: ${batchValue}`;
            multiOption.selected = true;
        }

        if (alertBox) alertBox.style.display = 'block';
    } catch (err) {
        console.error('Could not parse transferred quotes:', err);
    }
}

// ==========================================
// 7A. INTERACTIVE DELIVERY MAP & GPS PICKER
// ==========================================
let deliveryMapInstance = null;
let deliveryMapMarker = null;

function initDeliveryMap() {
    const mapContainer = document.getElementById('deliveryMap');
    if (!mapContainer || typeof L === 'undefined') return;

    const defaultLat = 33.7700;
    const defaultLng = 74.0920;

    deliveryMapInstance = L.map('deliveryMap').setView([defaultLat, defaultLng], 6);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors'
    }).addTo(deliveryMapInstance);

    deliveryMapMarker = L.marker([defaultLat, defaultLng], { draggable: true }).addTo(deliveryMapInstance);

    deliveryMapMarker.on('dragend', () => {
        const pos = deliveryMapMarker.getLatLng();
        updatePinAndReverseGeocode(pos.lat, pos.lng);
    });

    deliveryMapInstance.on('click', (e) => {
        deliveryMapMarker.setLatLng(e.latlng);
        updatePinAndReverseGeocode(e.latlng.lat, e.latlng.lng);
    });
}

async function updatePinAndReverseGeocode(lat, lng) {
    document.getElementById('deliveryLat').value = lat.toFixed(6);
    document.getElementById('deliveryLng').value = lng.toFixed(6);
    const hint = document.getElementById('mapCoordHint');
    if (hint) hint.textContent = `Pinned GPS: ${lat.toFixed(5)}, ${lng.toFixed(5)} — fetching street address...`;

    try {
        const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`);
        const data = await res.json();
        if (data && data.display_name) {
            document.getElementById('deliveryAddress').value = data.display_name;
            if (hint) hint.textContent = `Location verified (${lat.toFixed(5)}, ${lng.toFixed(5)}). Add shop number or landmark below if needed.`;
        }
    } catch (err) {
        if (hint) hint.textContent = `GPS pinned (${lat.toFixed(5)}, ${lng.toFixed(5)}). Please type your full shop address below.`;
    }
}

function detectUserGpsLocation() {
    if (!navigator.geolocation) {
        return alert('GPS is not supported by this browser. Please click your location on the map.');
    }
    const btn = document.getElementById('detectGpsBtn');
    if (btn) btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Detecting GPS...';

    navigator.geolocation.getCurrentPosition(
        (pos) => {
            const { latitude, longitude } = pos.coords;
            if (deliveryMapInstance && deliveryMapMarker) {
                deliveryMapInstance.setView([latitude, longitude], 16);
                deliveryMapMarker.setLatLng([latitude, longitude]);
            }
            updatePinAndReverseGeocode(latitude, longitude);
            if (btn) btn.innerHTML = '<i class="fa-solid fa-crosshairs"></i> Use My Current GPS Location';
        },
        () => {
            alert('Location permission denied. Please search your city or click directly on the map.');
            if (btn) btn.innerHTML = '<i class="fa-solid fa-crosshairs"></i> Use My Current GPS Location';
        },
        { enableHighAccuracy: true, timeout: 10000 }
    );
}

async function searchLocationOnMap() {
    const query = document.getElementById('mapSearchInput')?.value.trim();
    if (!query) return;
    try {
        const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`);
        const results = await res.json();
        if (!results || results.length === 0) {
            return alert('Location not found. Try entering a nearby town or PIN code.');
        }
        const lat = parseFloat(results[0].lat);
        const lng = parseFloat(results[0].lon);
        if (deliveryMapInstance && deliveryMapMarker) {
            deliveryMapInstance.setView([lat, lng], 15);
            deliveryMapMarker.setLatLng([lat, lng]);
        }
        updatePinAndReverseGeocode(lat, lng);
    } catch (err) {
        alert('Map search failed. Please click directly on the map.');
    }
}

// ==========================================
// 7B. RAZORPAY ONLINE PAYMENT GATEWAY
// ==========================================
async function openRazorpayGateway({ amountInRupees, businessName, customerEmail, customerPhone }) {
    const orderRes = await fetch(`${API_BASE_URL}/api/payments/create-order`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amountInRupees })
    });
    const orderData = await orderRes.json();
    if (!orderRes.ok) throw new Error(orderData.error || 'Unable to initialize payment gateway.');

    if (orderData.simulated || typeof Razorpay === 'undefined') {
        return {
            razorpay_order_id: `DEMO_ORD_${Date.now()}`,
            razorpay_payment_id: `DEMO_PAY_${Date.now()}`,
            razorpay_signature: 'DEMO_SIG'
        };
    }

    return new Promise((resolve, reject) => {
        const rzp = new Razorpay({
            key: orderData.keyId,
            amount: orderData.order.amount,
            currency: 'INR',
            name: 'FootCraft B2B Wholesale',
            description: 'Wholesale Footwear Carton Order',
            order_id: orderData.order.id,
            prefill: {
                name: businessName,
                email: customerEmail,
                contact: customerPhone
            },
            config: {
                display: {
                    blocks: {
                        upi_block: {
                            name: 'Pay via UPI / Google Pay / QR',
                            instruments: [{ method: 'upi' }]
                        }
                    },
                    sequence: ['block.upi_block'],
                    preferences: { show_default_blocks: true }
                }
            },
            theme: { color: '#5c4033' },
            handler: (response) => resolve(response),
            modal: {
                ondismiss: () => reject(new Error('Payment window closed before completion.'))
            }
        });
        rzp.open();
    });
}

// ==========================================
// 8. ORDER SUBMISSION & EMAIL DISPATCH
// ==========================================
async function sendOrderConfirmationEmails({ businessName, customerEmail, customerPhone, sellerEmail, skuDetails, caseQty }) {
    if (typeof emailjs === 'undefined') return;

    await emailjs.send(EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, {
        business_name: businessName,
        to_email: customerEmail,
        email: customerEmail,
        customer_email: customerEmail,
        seller_email: sellerEmail || '',
        customer_phone: customerPhone,
        sku_details: skuDetails,
        case_qty: caseQty
    });

    const cleanSeller = (sellerEmail || '').trim().toLowerCase();
    const cleanBuyer = (customerEmail || '').trim().toLowerCase();

    if (cleanSeller && cleanSeller !== cleanBuyer) {
        await emailjs.send(EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, {
            business_name: `${businessName} (New Order Received)`,
            to_email: cleanSeller,
            email: cleanSeller,
            customer_email: customerEmail,
            seller_email: cleanSeller,
            customer_phone: customerPhone,
            sku_details: skuDetails,
            case_qty: caseQty
        });
    }
}

async function handleFormSubmit(event) {
    event.preventDefault();

    const submitBtn = document.getElementById('submitOrderBtn');
    const businessName = document.getElementById('businessName').value.trim();
    const customerPhone = document.getElementById('customerPhone').value.trim();
    const customerEmail = document.getElementById('customerEmail').value.trim();
    const deliveryAddress = document.getElementById('deliveryAddress').value.trim();
    const deliveryLat = document.getElementById('deliveryLat').value || null;
    const deliveryLng = document.getElementById('deliveryLng').value || null;
    const paymentSelect = document.getElementById('paymentMethod');
    const paymentMethod = paymentSelect ? paymentSelect.value : 'CASH_ON_DELIVERY';
    const paymentLabel = paymentSelect ? paymentSelect.options[paymentSelect.selectedIndex].text : 'Cash on Delivery';

    if (!deliveryAddress) {
        return alert('Please pin your location on the map or enter your delivery shop address.');
    }

    const commonTypos = ['@gamil.com', '@gmial.com', '@gmal.com', '@yaho.com', '@hotmal.com'];
    if (commonTypos.some(typo => customerEmail.toLowerCase().endsWith(typo))) {
        return alert(`Did you mean "@gmail.com"? Please fix the typo in "${customerEmail}" before submitting.`);
    }

    const isInstantOnline = ['UPI_QR', 'DEBIT_CREDIT_CARD', 'NETBANKING'].includes(paymentMethod);
    const paymentStatus = isInstantOnline ? 'PAID_ONLINE' : 'COD_DUE_ON_DELIVERY';

    const skuSelect = document.getElementById('shoeSku');
    const selectedOption = skuSelect.options[skuSelect.selectedIndex];
    const selectedSkuText = activeMultiOrderSummary || selectedOption.text;
    const caseQty = parseInt(document.getElementById('caseQty').value, 10);
    const rawMultiItems = sessionStorage.getItem('bulkOrderItems');

    submitBtn.innerText = isInstantOnline ? 'Opening Payment Gateway...' : 'Processing Order...';
    submitBtn.disabled = true;

    try {
        let razorpayReceipt = null;
        if (isInstantOnline) {
            let totalRupees = 0;
            if (activeMultiOrderSummary && rawMultiItems) {
                const items = JSON.parse(rawMultiItems);
                totalRupees = items.reduce((sum, item) => sum + ((item.pricePerCase || 3600) * (item.cases || 1)), 0);
            } else {
                const selectedTitle = selectedOption.text.split(' (')[0];
                const unitRate = parseFloat(selectedOption.getAttribute('data-unit-price'))
                    || productCatalogData[selectedTitle]?.unitPrice
                    || 300;
                totalRupees = unitRate * 12 * caseQty;
            }

            razorpayReceipt = await openRazorpayGateway({
                amountInRupees: totalRupees,
                businessName,
                customerEmail,
                customerPhone
            });

            const verifyRes = await fetch(`${API_BASE_URL}/api/payments/verify`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    razorpay_order_id: razorpayReceipt.razorpay_order_id,
                    razorpay_payment_id: razorpayReceipt.razorpay_payment_id,
                    razorpay_signature: razorpayReceipt.razorpay_signature,
                    paymentMethod
                })
            });
            if (!verifyRes.ok) {
                const vData = await verifyRes.json();
                throw new Error(vData.error || 'Payment signature verification failed.');
            }
        }

        const notifiedSellers = new Set();

        if (activeMultiOrderSummary && rawMultiItems) {
            const items = JSON.parse(rawMultiItems);
            const ordersBySeller = {};

            items.forEach(item => {
                const seller = (item.sellerEmail || productCatalogData[item.name]?.sellerEmail || '').trim().toLowerCase();
                if (seller) notifiedSellers.add(seller);
                const groupKey = seller || 'unassigned';
                if (!ordersBySeller[groupKey]) {
                    ordersBySeller[groupKey] = { sellerEmail: seller, summaries: [], totalCases: 0 };
                }
                ordersBySeller[groupKey].summaries.push(`${item.name} (${item.cases} Cases)`);
                ordersBySeller[groupKey].totalCases += item.cases;
            });

            for (const group of Object.values(ordersBySeller)) {
                const sellerSkuSummary = group.summaries.join(' + ');

                const response = await fetch(`${API_BASE_URL}/api/orders`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        businessName,
                        sku: sellerSkuSummary,
                        caseQty: group.totalCases,
                        sellerEmail: group.sellerEmail || null,
                        buyerEmail: customerEmail,
                        customerPhone,
                        paymentMethod,
                        paymentStatus,
                        razorpayOrderId: razorpayReceipt?.razorpay_order_id || null,
                        deliveryAddress,
                        deliveryLat,
                        deliveryLng
                    })
                });

                const rawText = await response.text();
                const resData = rawText ? JSON.parse(rawText) : {};
                if (!response.ok) {
                    throw new Error(resData.error || 'Failed to save multi-seller order.');
                }

                if (resData.data?.seller_email) {
                    notifiedSellers.add(resData.data.seller_email.trim().toLowerCase());
                }

                if (!resData.serverEmailSent) {
                    await sendOrderConfirmationEmails({
                        businessName,
                        customerEmail,
                        customerPhone,
                        sellerEmail: group.sellerEmail || resData.data?.seller_email,
                        skuDetails: sellerSkuSummary,
                        caseQty: group.totalCases
                    });
                }
            }
        } else {
            const sellerEmail = (selectedOption.getAttribute('data-seller-email') || '').trim().toLowerCase();
            if (sellerEmail) notifiedSellers.add(sellerEmail);

            const response = await fetch(`${API_BASE_URL}/api/orders`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    businessName,
                    sku: selectedSkuText,
                    caseQty,
                    sellerEmail: sellerEmail || null,
                    buyerEmail: customerEmail,
                    customerPhone,
                    paymentMethod,
                    paymentStatus,
                    razorpayOrderId: razorpayReceipt?.razorpay_order_id || null,
                    deliveryAddress,
                    deliveryLat,
                    deliveryLng
                })
            });

            const rawText = await response.text();
            const resData = rawText ? JSON.parse(rawText) : {};
            if (!response.ok) {
                throw new Error(resData.error || 'Failed to save order to database.');
            }

            if (resData.data?.seller_email) {
                notifiedSellers.add(resData.data.seller_email.trim().toLowerCase());
            }

            if (!resData.serverEmailSent) {
                await sendOrderConfirmationEmails({
                    businessName,
                    customerEmail,
                    customerPhone,
                    sellerEmail: sellerEmail || resData.data?.seller_email,
                    skuDetails: selectedSkuText,
                    caseQty
                });
            }
        }

        renderSuccessView(businessName, selectedSkuText, caseQty, customerEmail, Array.from(notifiedSellers).join(', '), paymentLabel);

        localStorage.removeItem('quoteItems');
        sessionStorage.removeItem('bulkOrderItems');
        activeMultiOrderSummary = null;
        refreshCartBadge();
        await loadStorefrontProducts();

        const alertBox = document.getElementById('multiQuoteAlert');
        if (alertBox) alertBox.style.display = 'none';

    } catch (error) {
        console.error('Order submission error:', error);
        alert(error.message || 'Failed to submit order. Please check server and payment settings.');
    } finally {
        submitBtn.innerText = 'Confirm Order & Generate Proforma';
        submitBtn.disabled = false;
    }
}

function renderSuccessView(businessName, skuText, caseQty, email, sellerEmails, paymentLabel) {
    document.getElementById('proformaForm').style.display = 'none';
    document.getElementById('successBusinessName').textContent = businessName;
    document.getElementById('successOrderDetails').textContent = `${caseQty} Total Cases (${skuText})`;
    document.getElementById('successCustomerEmail').textContent = email;

    const paySpan = document.getElementById('successPaymentMode');
    if (paySpan) paySpan.textContent = paymentLabel || 'Cash on Delivery';

    const sellerSpan = document.getElementById('successSellerEmail');
    if (sellerSpan) sellerSpan.textContent = sellerEmails || 'Factory Sales Desk';

    document.getElementById('orderSuccessCard').style.display = 'block';
}

function resetOrderForm() {
    document.getElementById('proformaForm').reset();
    prefillLoggedInBuyer();
    document.getElementById('proformaForm').style.display = 'block';
    document.getElementById('orderSuccessCard').style.display = 'none';
}

document.addEventListener('DOMContentLoaded', async () => {
    initDeliveryMap();
    await loadStorefrontProducts();
    prefillLoggedInBuyer();
    refreshCartBadge();
    checkPrefilledMultiOrder();
});

// =========================================================
// FREE PWA ONE-TAP INSTALL + ANDROID APK FALLBACK
// =========================================================
let deferredInstallPrompt = null;

window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    const installBtn = document.getElementById('installAppBtn');
    if (installBtn) {
        installBtn.style.display = 'inline-flex';
    }
});

window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    const installBtn = document.getElementById('installAppBtn');
    if (installBtn) {
        installBtn.innerHTML = '<i class="fa-solid fa-circle-check"></i> App Installed';
    }
});

document.addEventListener('DOMContentLoaded', () => {
    const installBtn = document.getElementById('installAppBtn');
    if (!installBtn) return;

    // Hide button if already running inside the installed standalone app
    if (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true) {
        installBtn.style.display = 'none';
        return;
    }

    installBtn.addEventListener('click', async () => {
        if (deferredInstallPrompt) {
            deferredInstallPrompt.prompt();
            const { outcome } = await deferredInstallPrompt.userChoice;
            if (outcome === 'accepted') {
                deferredInstallPrompt = null;
            }
            return;
        }

        const isIos = /iphone|ipad|ipod/i.test(window.navigator.userAgent);
        if (isIos) {
            alert('To install FootCraft B2B on iPhone/iPad:\n1. Tap the Share button at the bottom of Safari.\n2. Scroll down and tap "Add to Home Screen".');
            return;
        }

        // Fallback for Android / Desktop browsers without native prompt: download the signed APK directly
        const link = document.createElement('a');
        link.href = 'downloads/FootCraft-B2B.apk';
        link.download = 'FootCraft-B2B.apk';
        document.body.appendChild(link);
        link.click();
        link.remove();
    });
});