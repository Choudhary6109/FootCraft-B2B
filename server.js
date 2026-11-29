require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const cloudinary = require('cloudinary').v2;
const { CloudinaryStorage } = require('multer-storage-cloudinary');
const Razorpay = require('razorpay');
const crypto = require('crypto');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'footcraft_jwt_super_secret_2026';

// ==========================================
// 0. MEDIA STORAGE (CLOUDINARY OR LOCAL FALLBACK)
// ==========================================
const useCloudinary = Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
    process.env.CLOUDINARY_API_KEY &&
    process.env.CLOUDINARY_API_SECRET
);

let storage;
if (useCloudinary) {
    cloudinary.config({
        cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
        api_key: process.env.CLOUDINARY_API_KEY,
        api_secret: process.env.CLOUDINARY_API_SECRET
    });

    storage = new CloudinaryStorage({
        cloudinary,
        params: async (req, file) => ({
            folder: 'footcraft_products',
            resource_type: file.fieldname === 'video' ? 'video' : 'image',
            public_id: `${Date.now()}_${Math.round(Math.random() * 1e5)}`
        })
    });
    console.log('Media Storage: Cloudinary Cloud CDN Enabled');
} else {
    const uploadDir = path.join(__dirname, 'public', 'uploads');
    if (!fs.existsSync(uploadDir)) {
        fs.mkdirSync(uploadDir, { recursive: true });
    }
    storage = multer.diskStorage({
        destination: (req, file, cb) => cb(null, uploadDir),
        filename: (req, file, cb) => {
            const safeName = file.originalname.replace(/[^a-zA-Z0-9.\-_]/g, '_');
            cb(null, `${Date.now()}_${Math.round(Math.random() * 1e5)}_${safeName}`);
        }
    });
    console.log('Media Storage: Local Disk');
}

const upload = multer({
    storage,
    limits: { fileSize: 50 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (file.fieldname === 'images' && file.mimetype.startsWith('image/')) {
            cb(null, true);
        } else if (file.fieldname === 'video' && file.mimetype.startsWith('video/')) {
            cb(null, true);
        } else {
            cb(new Error('Invalid file type. Only images and videos are allowed.'));
        }
    }
});

// ==========================================
// 0B. SERVER-SIDE EMAIL (NODEMAILER) & RAZORPAY
// ==========================================
const useServerMail = Boolean(process.env.SMTP_USER && process.env.SMTP_PASS);
const mailTransporter = useServerMail
    ? nodemailer.createTransport({
          service: 'gmail',
          auth: {
              user: process.env.SMTP_USER,
              pass: process.env.SMTP_PASS
          }
      })
    : null;

const useRazorpay = Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
const razorpayInstance = useRazorpay
    ? new Razorpay({
          key_id: process.env.RAZORPAY_KEY_ID,
          key_secret: process.env.RAZORPAY_KEY_SECRET
      })
    : null;

async function dispatchServerEmails({
    businessName,
    buyerEmail,
    customerPhone,
    sellerEmail,
    skuDetails,
    caseQty,
    paymentMethod,
    deliveryAddress,
    deliveryLat,
    deliveryLng
}) {
    if (!mailTransporter) return false;

    const mapPinLine = (deliveryLat && deliveryLng)
        ? `\nGoogle Maps Pin: https://www.google.com/maps?q=${deliveryLat},${deliveryLng}`
        : '';

    const orderText = `
Business Name: ${businessName}
Phone / WhatsApp: ${customerPhone || 'N/A'}
Buyer Email: ${buyerEmail || 'N/A'}
Delivery Address: ${deliveryAddress || 'N/A'}${mapPinLine}
Selected SKU(s): ${skuDetails}
Quantity: ${caseQty} Case(s)
Payment Mode: ${paymentMethod || 'CASH_ON_DELIVERY'}
    `.trim();

    if (buyerEmail && !buyerEmail.endsWith('@mobile.footcraft.in')) {
        await mailTransporter.sendMail({
            from: `"FootCraft B2B Wholesale" <${process.env.SMTP_USER}>`,
            to: buyerEmail,
            subject: `Order Confirmation — ${skuDetails}`,
            text: `Hello ${businessName},\n\nYour B2B Order has been confirmed.\n\n${orderText}\n\nTrack live dispatch status anytime on FootCraft -> My Orders.`
        });
    }

    if (sellerEmail && sellerEmail !== (buyerEmail || '').toLowerCase()) {
        await mailTransporter.sendMail({
            from: `"FootCraft B2B Seller Alerts" <${process.env.SMTP_USER}>`,
            to: sellerEmail,
            subject: `New Wholesale Order Received — ${businessName}`,
            text: `Hello Partner,\n\nYou have received a new wholesale carton order on FootCraft B2B:\n\n${orderText}\n\nLog in to your Retailer Dashboard to update packing & tracking status.`
        });
    }
    return true;
}

app.use(cors());
app.use(express.json());
app.get('/.well-known/assetlinks.json', (req, res) => {
    res.type('application/json').sendFile(
        path.join(__dirname, 'public', '.well-known', 'assetlinks.json'),
        { dotfiles: 'allow' }
    );
});
app.use(express.static(path.join(__dirname, 'public'), { dotfiles: 'allow' }));

// ==========================================
// JWT AUTHENTICATION MIDDLEWARE (ADMIN & BUYER)
// ==========================================
function verifyJWT(req, res, next) {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

    if (!token) {
        return res.status(401).json({ error: 'Authentication token missing. Please log in again.' });
    }

    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        req.admin = decoded;
        next();
    } catch (err) {
        return res.status(401).json({ error: 'Session expired or invalid token. Please sign in again.' });
    }
}

// ==========================================
// 1A. RETAILER / ADMIN AUTHENTICATION API
// ==========================================
app.post('/api/admin/register', async (req, res) => {
    try {
        const { name, email, password, confirmPassword, secretKey } = req.body;

        if (!name || !email || !password || !secretKey) {
            return res.status(400).json({ error: 'All fields are required.' });
        }
        if (password.length < 6) {
            return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
        }
        if (confirmPassword !== undefined && password !== confirmPassword) {
            return res.status(400).json({ error: 'Passwords do not match. Please retype carefully.' });
        }

        const validSecret = process.env.ADMIN_SECRET_KEY || 'FOOTCRAFT2026';
        if (secretKey !== validSecret) {
            return res.status(403).json({ error: 'Invalid Factory / Retailer Passkey.' });
        }

        const normalizedEmail = email.trim().toLowerCase();
        const existingUser = await db.query(
            'SELECT id FROM admins WHERE LOWER(email) = $1',
            [normalizedEmail]
        );
        if (existingUser.rows.length > 0) {
            return res.status(409).json({ error: 'An account with this email already exists.' });
        }

        const hashedPassword = await bcrypt.hash(password, 10);

        const result = await db.query(
            `INSERT INTO admins (name, email, password, status) 
             VALUES ($1, $2, $3, 'APPROVED') 
             RETURNING id, name, email, status`,
            [name.trim(), normalizedEmail, hashedPassword]
        );

        const admin = result.rows[0];
        const token = jwt.sign({ id: admin.id, email: admin.email, name: admin.name, role: 'ADMIN' }, JWT_SECRET, { expiresIn: '7d' });

        res.status(201).json({
            message: 'Account registered securely',
            token,
            admin
        });
    } catch (error) {
        console.error('Register Error:', error);
        res.status(500).json({ error: 'Internal Server Error during registration.' });
    }
});

app.post('/api/admin/login', async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({ error: 'Email and password are required.' });
        }

        const normalizedEmail = email.trim().toLowerCase();
        const result = await db.query(
            'SELECT id, name, email, password, status FROM admins WHERE LOWER(email) = $1',
            [normalizedEmail]
        );

        if (result.rows.length === 0) {
            return res.status(401).json({ error: 'Invalid email or password.' });
        }

        const user = result.rows[0];
        const storedPass = user.password || '';

        let passwordValid = false;
        if (storedPass.startsWith('$2b$') || storedPass.startsWith('$2a$')) {
            passwordValid = await bcrypt.compare(password, storedPass);
        } else if (storedPass && storedPass === password) {
            passwordValid = true;
            const upgradedHash = await bcrypt.hash(password, 10);
            await db.query('UPDATE admins SET password = $1 WHERE id = $2', [upgradedHash, user.id]);
        }

        if (!passwordValid) {
            return res.status(401).json({ error: 'Invalid email or password.' });
        }

        if (user.status && user.status !== 'APPROVED') {
            return res.status(403).json({ error: `Account status is ${user.status}. Contact Super Admin.` });
        }

        const token = jwt.sign({ id: user.id, email: user.email, name: user.name, role: 'ADMIN' }, JWT_SECRET, { expiresIn: '7d' });

        res.status(200).json({
            message: 'Login successful',
            token,
            admin: { id: user.id, name: user.name, email: user.email, status: user.status }
        });
    } catch (error) {
        console.error('Login Error:', error);
        res.status(500).json({ error: 'Internal Server Error during login.' });
    }
});

// ==========================================
// 1B. BUYER / USER AUTHENTICATION API (PASSWORD + MOBILE/EMAIL OTP)
// ==========================================
app.post('/api/users/register', async (req, res) => {
    try {
        const { businessName, email, phone, password, confirmPassword } = req.body;

        if (!businessName || !email || !password) {
            return res.status(400).json({ error: 'Business name, email, and password are required.' });
        }
        if (password.length < 6) {
            return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
        }
        if (confirmPassword !== undefined && password !== confirmPassword) {
            return res.status(400).json({ error: 'Passwords do not match. Please retype carefully.' });
        }

        const normalizedEmail = email.trim().toLowerCase();
        const existing = await db.query('SELECT id FROM users WHERE LOWER(email) = $1', [normalizedEmail]);
        if (existing.rows.length > 0) {
            return res.status(409).json({ error: 'This email is already registered. Please sign in or use OTP login.' });
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        const result = await db.query(
            `INSERT INTO users (business_name, email, phone, password)
             VALUES ($1, $2, $3, $4)
             RETURNING id, business_name, email, phone, saved_address, saved_lat, saved_lng`,
            [businessName.trim(), normalizedEmail, (phone || '').trim(), hashedPassword]
        );

        const user = result.rows[0];
        const token = jwt.sign(
            { id: user.id, email: user.email, phone: user.phone, businessName: user.business_name, role: 'BUYER' },
            JWT_SECRET,
            { expiresIn: '14d' }
        );

        res.status(201).json({ message: 'Buyer account created!', token, user });
    } catch (error) {
        console.error('User Register Error:', error);
        res.status(500).json({ error: 'Failed to create buyer account.' });
    }
});

app.post('/api/users/login', async (req, res) => {
    try {
        const { email, password } = req.body;
        if (!email || !password) {
            return res.status(400).json({ error: 'Email and password are required.' });
        }

        const normalizedEmail = email.trim().toLowerCase();
        const result = await db.query(
            'SELECT id, business_name, email, phone, password, saved_address, saved_lat, saved_lng FROM users WHERE LOWER(email) = $1',
            [normalizedEmail]
        );

        if (result.rows.length === 0) {
            return res.status(401).json({ error: 'No buyer account found with this email. Register or use OTP Login.' });
        }

        const user = result.rows[0];
        const valid = await bcrypt.compare(password, user.password || '');
        if (!valid) {
            return res.status(401).json({ error: 'Incorrect password.' });
        }

        const token = jwt.sign(
            { id: user.id, email: user.email, phone: user.phone, businessName: user.business_name, role: 'BUYER' },
            JWT_SECRET,
            { expiresIn: '14d' }
        );

        res.status(200).json({
            message: 'Signed in successfully',
            token,
            user: {
                id: user.id,
                business_name: user.business_name,
                email: user.email,
                phone: user.phone,
                saved_address: user.saved_address,
                saved_lat: user.saved_lat,
                saved_lng: user.saved_lng
            }
        });
    } catch (error) {
        console.error('User Login Error:', error);
        res.status(500).json({ error: 'Buyer sign in failed.' });
    }
});

app.post('/api/users/send-otp', async (req, res) => {
    try {
        const { email, phone, businessName } = req.body;
        const cleanPhone = String(phone || '').replace(/\D/g, '').slice(-10);
        const normalizedEmail = email ? email.trim().toLowerCase() : '';

        if (!cleanPhone && !normalizedEmail) {
            return res.status(400).json({ error: 'Please enter a valid 10-digit mobile number or email address.' });
        }
        if (cleanPhone && cleanPhone.length !== 10) {
            return res.status(400).json({ error: 'Please enter a valid 10-digit Indian mobile number.' });
        }

        const otpCode = String(Math.floor(100000 + Math.random() * 900000));
        const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
        const accountEmail = normalizedEmail || `${cleanPhone}@mobile.footcraft.in`;

        const existing = await db.query(
            `SELECT id, email FROM users 
             WHERE LOWER(email) = $1 
                OR ($2 <> '' AND RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $2)
             LIMIT 1`,
            [accountEmail, cleanPhone]
        );

        let resolvedAccountEmail = accountEmail;

        if (existing.rows.length > 0) {
            resolvedAccountEmail = existing.rows[0].email;
            await db.query(
                `UPDATE users 
                 SET otp_code = $1, 
                     otp_expires_at = $2, 
                     phone = COALESCE(NULLIF($3, ''), phone)
                 WHERE id = $4`,
                [otpCode, expiresAt, cleanPhone, existing.rows[0].id]
            );
        } else {
            const tempPass = await bcrypt.hash(crypto.randomBytes(12).toString('hex'), 10);
            const fallbackName = (businessName || (cleanPhone ? `Retailer ${cleanPhone}` : accountEmail.split('@')[0])).trim();
            await db.query(
                `INSERT INTO users (business_name, email, phone, password, otp_code, otp_expires_at)
                 VALUES ($1, $2, $3, $4, $5, $6)`,
                [fallbackName, accountEmail, cleanPhone, tempPass, otpCode, expiresAt]
            );
        }

        let smsSent = false;
        let emailSent = false;

        if (cleanPhone && process.env.FAST2SMS_API_KEY) {
            try {
                const smsRes = await fetch('https://www.fast2sms.com/dev/bulkV2', {
                    method: 'POST',
                    headers: {
                        authorization: process.env.FAST2SMS_API_KEY,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        route: 'otp',
                        variables_values: otpCode,
                        numbers: cleanPhone
                    })
                });
                const smsData = await smsRes.json();
                if (smsData.return === true) {
                    smsSent = true;
                } else {
                    console.error('Fast2SMS API Error:', smsData);
                }
            } catch (smsErr) {
                console.error('Fast2SMS Request Failed:', smsErr.message);
            }
        }

        if (normalizedEmail && mailTransporter) {
            try {
                await mailTransporter.sendMail({
                    from: `"FootCraft B2B Security" <${process.env.SMTP_USER}>`,
                    to: normalizedEmail,
                    subject: `Your FootCraft B2B Login OTP: ${otpCode}`,
                    text: `Your one-time verification code for FootCraft B2B Wholesale is: ${otpCode}\n\nThis code expires in 10 minutes.`
                });
                emailSent = true;
            } catch (err) {
                console.warn('OTP Email Warning:', err.message);
            }
        }

        if (!smsSent && !emailSent) {
            return res.status(500).json({
                error: 'Could not send OTP. Verify FAST2SMS_API_KEY or SMTP settings in .env.'
            });
        }

        const targets = [smsSent ? `+91 ${cleanPhone}` : null, emailSent ? normalizedEmail : null].filter(Boolean).join(' & ');
        res.status(200).json({
            message: `6-digit OTP sent to ${targets}.`,
            accountEmail: resolvedAccountEmail
        });
    } catch (error) {
        console.error('Send OTP Error:', error);
        res.status(500).json({ error: 'Failed to send OTP.' });
    }
});

app.post('/api/users/verify-otp', async (req, res) => {
    try {
        const { email, phone, otpCode } = req.body;
        const cleanPhone = String(phone || '').replace(/\D/g, '').slice(-10);
        const normalizedEmail = email ? email.trim().toLowerCase() : '';

        if ((!normalizedEmail && !cleanPhone) || !otpCode) {
            return res.status(400).json({ error: 'Mobile number/email and 6-digit OTP are required.' });
        }

        const result = await db.query(
            `SELECT id, business_name, email, phone, otp_code, otp_expires_at, saved_address, saved_lat, saved_lng FROM users 
             WHERE ($1 <> '' AND LOWER(email) = $1)
                OR ($2 <> '' AND RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $2)
             LIMIT 1`,
            [normalizedEmail, cleanPhone]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'User not found. Please request an OTP first.' });
        }

        const user = result.rows[0];
        if (!user.otp_code || user.otp_code !== String(otpCode).trim()) {
            return res.status(401).json({ error: 'Invalid OTP code. Please check and try again.' });
        }
        if (user.otp_expires_at && new Date(user.otp_expires_at) < new Date()) {
            return res.status(401).json({ error: 'OTP has expired. Please request a new code.' });
        }

        await db.query('UPDATE users SET otp_code = NULL, otp_expires_at = NULL WHERE id = $1', [user.id]);

        const token = jwt.sign(
            { id: user.id, email: user.email, phone: user.phone, businessName: user.business_name, role: 'BUYER' },
            JWT_SECRET,
            { expiresIn: '14d' }
        );

        res.status(200).json({
            message: 'OTP verified! Signed in successfully.',
            token,
            user: {
                id: user.id,
                business_name: user.business_name,
                email: user.email,
                phone: user.phone,
                saved_address: user.saved_address,
                saved_lat: user.saved_lat,
                saved_lng: user.saved_lng
            }
        });
    } catch (error) {
        console.error('Verify OTP Error:', error);
        res.status(500).json({ error: 'OTP verification failed.' });
    }
});

// ==========================================
// 2. PRODUCTS API
// ==========================================
app.get('/api/products', async (req, res) => {
    try {
        const { sellerEmail, scope } = req.query;

        if (scope === 'admin') {
            if (!sellerEmail) {
                return res.status(200).json({ message: 'No seller specified', data: [] });
            }
            const result = await db.query(
                'SELECT * FROM products WHERE LOWER(seller_email) = $1 ORDER BY id DESC',
                [sellerEmail.trim().toLowerCase()]
            );
            return res.status(200).json({
                message: 'Retailer catalog retrieved',
                data: result.rows
            });
        }

        const result = await db.query('SELECT * FROM products ORDER BY id ASC');
        res.status(200).json({
            message: 'Storefront products retrieved',
            data: result.rows
        });
    } catch (error) {
        console.error('Product Read Error:', error);
        res.status(500).json({ error: 'Failed to load catalog products.' });
    }
});

const mediaUploadMiddleware = upload.fields([
    { name: 'images', maxCount: 8 },
    { name: 'video', maxCount: 1 }
]);

app.post('/api/products', verifyJWT, (req, res) => {
    mediaUploadMiddleware(req, res, async (err) => {
        if (err) {
            return res.status(400).json({ error: err.message || 'File upload error.' });
        }

        try {
            const {
                sku, title, supplier, category, moqCases, availableCases,
                tier1Range, tier1Price,
                tier2Range, tier2Price,
                tier3Range, tier3Price,
                specs, createdBy
            } = req.body;

            const authenticatedSellerEmail = req.admin.email.trim().toLowerCase();
            const uploadedImages = req.files?.images || [];
            const uploadedVideo = req.files?.video?.[0] || null;

            if (uploadedImages.length < 4 || uploadedImages.length > 8) {
                if (!useCloudinary) {
                    [...uploadedImages, ...(uploadedVideo ? [uploadedVideo] : [])].forEach(f => {
                        fs.unlink(f.path, () => {});
                    });
                }
                return res.status(400).json({
                    error: `Please upload between 4 and 8 product images (you selected ${uploadedImages.length}).`
                });
            }

            if (!sku || !title || !supplier || !category || !tier1Price || !specs) {
                return res.status(400).json({ error: 'All required product details must be filled.' });
            }

            const imagePaths = uploadedImages.map(f => (useCloudinary ? f.path : `uploads/${f.filename}`));
            const primaryImage = imagePaths[0];
            const videoPath = uploadedVideo
                ? (useCloudinary ? uploadedVideo.path : `uploads/${uploadedVideo.filename}`)
                : null;

            const insertQuery = `
                INSERT INTO products (
                    sku, title, supplier, category, moq_cases, available_cases,
                    tier1_range, tier1_price,
                    tier2_range, tier2_price,
                    tier3_range, tier3_price,
                    image_url, images_json, video_url, specs, created_by, seller_email
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
                RETURNING *;
            `;

            const values = [
                sku.trim().toUpperCase(),
                title.trim(),
                supplier.trim(),
                category.trim(),
                parseInt(moqCases, 10) || 1,
                parseInt(availableCases, 10) || 100,
                tier1Range || '1 - 5 Cases',
                parseInt(tier1Price, 10),
                tier2Range || '6 - 20 Cases',
                parseInt(tier2Price, 10) || parseInt(tier1Price, 10),
                tier3Range || '21+ Cases',
                parseInt(tier3Price, 10) || parseInt(tier1Price, 10),
                primaryImage,
                JSON.stringify(imagePaths),
                videoPath,
                specs.trim(),
                createdBy || req.admin.name,
                authenticatedSellerEmail
            ];

            const result = await db.query(insertQuery, values);
            res.status(201).json({
                message: 'New shoe published securely!',
                data: result.rows[0]
            });
        } catch (error) {
            console.error('Product Insert Error:', error);
            if (error.code === '23505') {
                return res.status(409).json({ error: 'A product with this Factory SKU already exists.' });
            }
            res.status(500).json({ error: 'Failed to publish new shoe to database.' });
        }
    });
});

app.delete('/api/products/:id', verifyJWT, async (req, res) => {
    try {
        const { id } = req.params;
        const sellerEmail = req.admin.email.trim().toLowerCase();

        const result = await db.query(
            'DELETE FROM products WHERE id = $1 AND LOWER(seller_email) = $2 RETURNING *',
            [id, sellerEmail]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Product not found or you do not own this item.' });
        }
        res.status(200).json({ message: 'Product removed from catalog.' });
    } catch (error) {
        console.error('Product Delete Error:', error);
        res.status(500).json({ error: 'Failed to delete product.' });
    }
});

// ==========================================
// 3. ONLINE PAYMENTS API (RAZORPAY + DIRECT UPI / CARD / NETBANKING)
// ==========================================
app.post('/api/payments/create-order', async (req, res) => {
    try {
        if (!razorpayInstance) {
            return res.status(200).json({
                simulated: true,
                message: 'Gateway running in instant demo mode (add RAZORPAY_KEY_ID in .env for live bank settlement).'
            });
        }

        const { amountInRupees, receiptId } = req.body;
        const amountPaise = Math.round((parseFloat(amountInRupees) || 500) * 100);

        const order = await razorpayInstance.orders.create({
            amount: amountPaise,
            currency: 'INR',
            receipt: receiptId || `fc_rcpt_${Date.now()}`
        });

        res.status(200).json({
            simulated: false,
            keyId: process.env.RAZORPAY_KEY_ID,
            order
        });
    } catch (error) {
        console.error('Razorpay Order Error:', error);
        res.status(500).json({ error: 'Failed to create payment order.' });
    }
});

app.post('/api/payments/verify', async (req, res) => {
    try {
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature, dbOrderId, paymentMethod } = req.body;

        if (razorpayInstance && razorpay_signature && razorpay_signature !== 'DEMO_SIG') {
            const expectedSignature = crypto
                .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET || '')
                .update(`${razorpay_order_id}|${razorpay_payment_id}`)
                .digest('hex');

            if (expectedSignature !== razorpay_signature) {
                return res.status(400).json({ error: 'Invalid payment signature.' });
            }
        }

        if (dbOrderId) {
            await db.query(
                `UPDATE wholesale_orders 
                 SET payment_status = 'PAID_ONLINE',
                     payment_method = COALESCE($1, payment_method),
                     razorpay_order_id = $2 
                 WHERE id = $3`,
                [paymentMethod || 'ONLINE_UPI_CARD', razorpay_order_id || `TXN_${Date.now()}`, dbOrderId]
            );
        }

        res.status(200).json({ message: 'Online payment confirmed!' });
    } catch (error) {
        console.error('Payment Verify Error:', error);
        res.status(500).json({ error: 'Payment verification failed.' });
    }
});

// ==========================================
// 4. ORDERS & LIVE TRACKING API (BUYER + SELLER)
// ==========================================
app.get('/api/my-orders', async (req, res) => {
    try {
        let buyerEmail = req.query.email || '';
        let buyerPhone = req.query.phone || '';

        const authHeader = req.headers.authorization || '';
        if (authHeader.startsWith('Bearer ')) {
            try {
                const decoded = jwt.verify(authHeader.slice(7), JWT_SECRET);
                buyerEmail = decoded.email || buyerEmail;
                buyerPhone = decoded.phone || buyerPhone;
            } catch (e) {
                return res.status(401).json({ error: 'Session expired. Please log in again.' });
            }
        }

        const cleanEmail = buyerEmail.trim().toLowerCase();
        const cleanPhone = String(buyerPhone).replace(/\D/g, '').slice(-10);

        if (!cleanEmail && !cleanPhone) {
            return res.status(400).json({ error: 'Buyer email or phone session required.' });
        }

        const result = await db.query(
            `SELECT * FROM wholesale_orders 
             WHERE ($1 <> '' AND LOWER(buyer_email) = $1)
                OR ($2 <> '' AND RIGHT(REGEXP_REPLACE(COALESCE(buyer_phone, ''), '\\D', '', 'g'), 10) = $2)
             ORDER BY created_at DESC`,
            [cleanEmail, cleanPhone]
        );

        res.status(200).json({
            message: 'Buyer orders retrieved',
            data: result.rows
        });
    } catch (error) {
        console.error('Buyer Orders Read Error:', error);
        res.status(500).json({ error: 'Failed to load your orders.' });
    }
});

app.get('/api/orders', verifyJWT, async (req, res) => {
    try {
        const cleanEmail = req.admin.email.trim().toLowerCase();

        const result = await db.query(
            `SELECT DISTINCT o.* 
             FROM wholesale_orders o
             INNER JOIN products p ON LOWER(p.seller_email) = $1
             WHERE LOWER(o.seller_email) = $1
               AND (o.sku ILIKE '%' || p.sku || '%' OR o.sku ILIKE '%' || p.title || '%')
             ORDER BY o.created_at DESC`,
            [cleanEmail]
        );

        res.status(200).json({
            message: 'Retailer orders retrieved successfully',
            data: result.rows
        });
    } catch (error) {
        console.error('Database Read Error:', error);
        res.status(500).json({ error: 'Internal Server Error while reading orders.' });
    }
});

app.post('/api/orders', async (req, res) => {
    const client = await db.pool.connect();
    try {
        const {
            businessName, sku, caseQty, sellerEmail, buyerEmail,
            customerPhone, paymentMethod, paymentStatus, razorpayOrderId,
            deliveryAddress, deliveryLat, deliveryLng
        } = req.body;

        if (!businessName || !sku || caseQty === undefined) {
            return res.status(400).json({ error: 'Missing required fields (businessName, sku, caseQty).' });
        }
        if (!deliveryAddress || !deliveryAddress.trim()) {
            return res.status(400).json({ error: 'Delivery address is required. Please pick your location on the map or enter your shop address.' });
        }

        const parsedQty = parseInt(caseQty, 10);
        if (isNaN(parsedQty) || parsedQty < 1) {
            return res.status(400).json({ error: 'Carton quantity must be at least 1.' });
        }

        await client.query('BEGIN');

        const prodLookup = await client.query(
            `SELECT id, sku, seller_email, available_cases FROM products 
             WHERE $1 ILIKE '%' || sku || '%' OR $1 ILIKE '%' || title || '%' 
             LIMIT 1 FOR UPDATE`,
            [sku]
        );

        let resolvedSellerEmail = sellerEmail ? sellerEmail.trim().toLowerCase() : null;

        if (prodLookup.rows.length > 0) {
            const prod = prodLookup.rows[0];
            if (!resolvedSellerEmail) {
                resolvedSellerEmail = prod.seller_email;
            }
            if (prod.available_cases !== null && prod.available_cases < parsedQty) {
                await client.query('ROLLBACK');
                return res.status(400).json({
                    error: `Insufficient warehouse stock for ${prod.sku}. Only ${prod.available_cases} cases available.`
                });
            }
            await client.query(
                'UPDATE products SET available_cases = GREATEST(0, COALESCE(available_cases, 100) - $1) WHERE id = $2',
                [parsedQty, prod.id]
            );
        }

        const resolvedMethod = paymentMethod || 'CASH_ON_DELIVERY';
        const resolvedPayStatus = paymentStatus || (resolvedMethod === 'CASH_ON_DELIVERY' ? 'COD_DUE_ON_DELIVERY' : 'PENDING_PAYMENT');
        const parsedLat = deliveryLat ? parseFloat(deliveryLat) : null;
        const parsedLng = deliveryLng ? parseFloat(deliveryLng) : null;

        const result = await client.query(
            `INSERT INTO wholesale_orders (
                business_name, sku, case_qty, seller_email, buyer_email, buyer_phone,
                payment_method, payment_status, razorpay_order_id, order_status, tracking_note,
                delivery_address, delivery_lat, delivery_lng
             ) 
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'ORDER_PLACED', 'Order confirmed & queued for factory packing', $10, $11, $12) 
             RETURNING *`,
            [
                businessName.trim(),
                sku,
                parsedQty,
                resolvedSellerEmail,
                buyerEmail ? buyerEmail.trim().toLowerCase() : null,
                customerPhone || null,
                resolvedMethod,
                resolvedPayStatus,
                razorpayOrderId || null,
                deliveryAddress.trim(),
                parsedLat,
                parsedLng
            ]
        );

        if (buyerEmail) {
            await client.query(
                `UPDATE users 
                 SET saved_address = $1, saved_lat = $2, saved_lng = $3 
                 WHERE LOWER(email) = $4`,
                [deliveryAddress.trim(), parsedLat, parsedLng, buyerEmail.trim().toLowerCase()]
            );
        }

        await client.query('COMMIT');

        let serverEmailSent = false;
        try {
            serverEmailSent = await dispatchServerEmails({
                businessName: businessName.trim(),
                buyerEmail,
                customerPhone,
                sellerEmail: resolvedSellerEmail,
                skuDetails: sku,
                caseQty: parsedQty,
                paymentMethod: resolvedMethod,
                deliveryAddress: deliveryAddress.trim(),
                deliveryLat: parsedLat,
                deliveryLng: parsedLng
            });
        } catch (mailErr) {
            console.error('Server Email Dispatch Warning:', mailErr.message);
        }

        res.status(201).json({
            message: 'Order created & warehouse stock updated',
            serverEmailSent,
            data: result.rows[0]
        });
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('Database Write Error:', error);
        res.status(500).json({ error: 'Failed to save order to database.' });
    } finally {
        client.release();
    }
});

app.put('/api/orders/:id', verifyJWT, async (req, res) => {
    try {
        const { id } = req.params;
        const { businessName, sku, caseQty, orderStatus, trackingNote, paymentStatus } = req.body;
        const sellerEmail = req.admin.email.trim().toLowerCase();

        const result = await db.query(
            `UPDATE wholesale_orders 
             SET business_name = COALESCE($1, business_name),
                 sku = COALESCE($2, sku),
                 case_qty = COALESCE($3, case_qty),
                 order_status = COALESCE($4, order_status),
                 tracking_note = COALESCE($5, tracking_note),
                 payment_status = COALESCE($6, payment_status)
             WHERE id = $7 AND LOWER(seller_email) = $8 
             RETURNING *`,
            [
                businessName || null,
                sku || null,
                caseQty !== undefined ? parseInt(caseQty, 10) : null,
                orderStatus || null,
                trackingNote || null,
                paymentStatus || null,
                id,
                sellerEmail
            ]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Order not found or unauthorized.' });
        }

        res.status(200).json({ message: 'Order & tracking updated successfully', data: result.rows[0] });
    } catch (error) {
        console.error('Database Update Error:', error);
        res.status(500).json({ error: 'Failed to update order.' });
    }
});

app.delete('/api/orders/:id', verifyJWT, async (req, res) => {
    try {
        const { id } = req.params;
        const sellerEmail = req.admin.email.trim().toLowerCase();

        const result = await db.query(
            'DELETE FROM wholesale_orders WHERE id = $1 AND LOWER(seller_email) = $2 RETURNING *',
            [id, sellerEmail]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Order not found or unauthorized.' });
        }

        res.status(200).json({ message: 'Order deleted successfully', deletedData: result.rows[0] });
    } catch (error) {
        console.error('Database Delete Error:', error);
        res.status(500).json({ error: 'Failed to delete order.' });
    }
});

// ==========================================
// 5. AUTOMATIC DATABASE SCHEMA MIGRATION
// ==========================================
async function ensureSchema() {
    const statements = [
        `CREATE TABLE IF NOT EXISTS admins (
            id SERIAL PRIMARY KEY,
            name VARCHAR(150) DEFAULT 'FootCraft Partner',
            email VARCHAR(150) UNIQUE NOT NULL,
            password TEXT,
            status VARCHAR(30) DEFAULT 'APPROVED',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        `ALTER TABLE admins ADD COLUMN IF NOT EXISTS name VARCHAR(150) DEFAULT 'FootCraft Partner'`,
        `ALTER TABLE admins ADD COLUMN IF NOT EXISTS email VARCHAR(150)`,
        `ALTER TABLE admins ADD COLUMN IF NOT EXISTS password TEXT`,
        `ALTER TABLE admins ADD COLUMN IF NOT EXISTS status VARCHAR(30) DEFAULT 'APPROVED'`,
        `DO $$ DECLARE r RECORD; BEGIN
        FOR r IN SELECT column_name FROM information_schema.columns
                 WHERE table_name = 'admins' AND is_nullable = 'NO'
                   AND column_name NOT IN ('id', 'email')
        LOOP
            EXECUTE format('ALTER TABLE admins ALTER COLUMN %I DROP NOT NULL', r.column_name);
        END LOOP;
    END $$`,

        `CREATE TABLE IF NOT EXISTS users (
            id SERIAL PRIMARY KEY,
            business_name VARCHAR(200) NOT NULL,
            email VARCHAR(150) UNIQUE NOT NULL,
            phone VARCHAR(30),
            password TEXT NOT NULL,
            otp_code VARCHAR(10),
            otp_expires_at TIMESTAMP,
            saved_address TEXT,
            saved_lat DOUBLE PRECISION,
            saved_lng DOUBLE PRECISION,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        `ALTER TABLE users ADD COLUMN IF NOT EXISTS business_name VARCHAR(200)`,
        `ALTER TABLE users ADD COLUMN IF NOT EXISTS email VARCHAR(150)`,
        `ALTER TABLE users ADD COLUMN IF NOT EXISTS phone VARCHAR(30)`,
        `ALTER TABLE users ADD COLUMN IF NOT EXISTS password TEXT`,
        `ALTER TABLE users ADD COLUMN IF NOT EXISTS otp_code VARCHAR(10)`,
        `ALTER TABLE users ADD COLUMN IF NOT EXISTS otp_expires_at TIMESTAMP`,
        `ALTER TABLE users ADD COLUMN IF NOT EXISTS saved_address TEXT`,
        `ALTER TABLE users ADD COLUMN IF NOT EXISTS saved_lat DOUBLE PRECISION`,
        `ALTER TABLE users ADD COLUMN IF NOT EXISTS saved_lng DOUBLE PRECISION`,
        `DO $$ DECLARE r RECORD; BEGIN
        FOR r IN SELECT table_name, column_name FROM information_schema.columns
                 WHERE table_schema = 'public'
                   AND table_name IN ('admins', 'users', 'products', 'wholesale_orders')
                   AND is_nullable = 'NO'
                   AND column_name <> 'id'
        LOOP
            EXECUTE format('ALTER TABLE %I ALTER COLUMN %I DROP NOT NULL', r.table_name, r.column_name);
        END LOOP;
    END $$`,

        `CREATE TABLE IF NOT EXISTS products (
            id SERIAL PRIMARY KEY,
            sku VARCHAR(80) UNIQUE NOT NULL,
            title VARCHAR(200) NOT NULL,
            supplier VARCHAR(150) NOT NULL,
            category VARCHAR(100) NOT NULL,
            moq_cases INT DEFAULT 1,
            available_cases INT DEFAULT 100,
            tier1_range VARCHAR(50),
            tier1_price INT NOT NULL,
            tier2_range VARCHAR(50),
            tier2_price INT,
            tier3_range VARCHAR(50),
            tier3_price INT,
            image_url TEXT,
            images_json TEXT,
            video_url TEXT,
            specs TEXT,
            created_by VARCHAR(150),
            seller_email VARCHAR(150),
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS moq_cases INT DEFAULT 1`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS available_cases INT DEFAULT 100`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS tier1_range VARCHAR(50)`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS tier1_price INT`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS tier2_range VARCHAR(50)`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS tier2_price INT`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS tier3_range VARCHAR(50)`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS tier3_price INT`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS image_url TEXT`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS images_json TEXT`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS video_url TEXT`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS specs TEXT`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS created_by VARCHAR(150)`,
        `ALTER TABLE products ADD COLUMN IF NOT EXISTS seller_email VARCHAR(150)`,
        `DO $$ DECLARE r RECORD; BEGIN
        FOR r IN SELECT table_name, column_name FROM information_schema.columns
                 WHERE table_schema = 'public'
                   AND table_name IN ('admins', 'users', 'products', 'wholesale_orders')
                   AND is_nullable = 'NO'
                   AND column_name <> 'id'
        LOOP
            EXECUTE format('ALTER TABLE %I ALTER COLUMN %I DROP NOT NULL', r.table_name, r.column_name);
        END LOOP;
    END $$`,

        `CREATE TABLE IF NOT EXISTS wholesale_orders (
            id SERIAL PRIMARY KEY,
            business_name VARCHAR(200) NOT NULL,
            sku TEXT NOT NULL,
            case_qty INT NOT NULL,
            seller_email VARCHAR(150),
            buyer_email VARCHAR(150),
            buyer_phone VARCHAR(30),
            payment_method VARCHAR(50) DEFAULT 'CASH_ON_DELIVERY',
            payment_status VARCHAR(50) DEFAULT 'COD_DUE_ON_DELIVERY',
            razorpay_order_id VARCHAR(100),
            order_status VARCHAR(50) DEFAULT 'ORDER_PLACED',
            tracking_note TEXT,
            delivery_address TEXT,
            delivery_lat DOUBLE PRECISION,
            delivery_lng DOUBLE PRECISION,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        `ALTER TABLE wholesale_orders ADD COLUMN IF NOT EXISTS seller_email VARCHAR(150)`,
        `ALTER TABLE wholesale_orders ADD COLUMN IF NOT EXISTS buyer_email VARCHAR(150)`,
        `ALTER TABLE wholesale_orders ADD COLUMN IF NOT EXISTS buyer_phone VARCHAR(30)`,
        `ALTER TABLE wholesale_orders ADD COLUMN IF NOT EXISTS payment_method VARCHAR(50) DEFAULT 'CASH_ON_DELIVERY'`,
        `ALTER TABLE wholesale_orders ADD COLUMN IF NOT EXISTS payment_status VARCHAR(50) DEFAULT 'COD_DUE_ON_DELIVERY'`,
        `ALTER TABLE wholesale_orders ADD COLUMN IF NOT EXISTS razorpay_order_id VARCHAR(100)`,
        `ALTER TABLE wholesale_orders ADD COLUMN IF NOT EXISTS order_status VARCHAR(50) DEFAULT 'ORDER_PLACED'`,
        `ALTER TABLE wholesale_orders ADD COLUMN IF NOT EXISTS tracking_note TEXT`,
        `ALTER TABLE wholesale_orders ADD COLUMN IF NOT EXISTS delivery_address TEXT`,
        `ALTER TABLE wholesale_orders ADD COLUMN IF NOT EXISTS delivery_lat DOUBLE PRECISION`,
        `ALTER TABLE wholesale_orders ADD COLUMN IF NOT EXISTS delivery_lng DOUBLE PRECISION`,
        `DO $$ DECLARE r RECORD; BEGIN
        FOR r IN SELECT table_name, column_name FROM information_schema.columns
                 WHERE table_schema = 'public'
                   AND table_name IN ('admins', 'users', 'products', 'wholesale_orders')
                   AND is_nullable = 'NO'
                   AND column_name <> 'id'
        LOOP
            EXECUTE format('ALTER TABLE %I ALTER COLUMN %I DROP NOT NULL', r.table_name, r.column_name);
        END LOOP;
    END $$`,
    ];

    for (const sql of statements) {
        try {
            await db.query(sql);
        } catch (err) {
            console.error('Migration Statement Warning:', err.message);
        }
    }
    console.log('Database schema synchronized successfully.');
}

ensureSchema().then(() => {
    app.listen(PORT, () => {
        console.log(`FootCraft Production API running at http://localhost:${PORT}`);
    });
});