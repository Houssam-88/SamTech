const translations = {};
let currentLang = 'pt';

async function loadLanguage(lang) {
    if (translations[lang]) {
        currentLang = lang;
        applyLanguage();
        return;
    }
    try {
        const res = await fetch(`/seller/locales/${lang}.json?v=20261125-1`);
        if (!res.ok) throw new Error('Failed to load');
        translations[lang] = await res.json();
        currentLang = lang;
        applyLanguage();
    } catch (e) {
        console.error('Language load error:', e);
    }
}

function t(key) {
    return translations[currentLang]?.[key] || key;
}

function applyLanguage() {
    document.documentElement.dir = currentLang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = currentLang;
    
    document.querySelectorAll('[data-i18n]').forEach(el => {
        const key = el.getAttribute('data-i18n');
        el.textContent = t(key);
    });
    
    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
        el.placeholder = t(el.getAttribute('data-i18n-placeholder'));
    });
    const sel = document.getElementById('sellerLangSelect');
    if (sel) sel.value = currentLang;
    const headerSel = document.getElementById('sellerMenuLanguage');
    if (headerSel) headerSel.value = currentLang;
}

function setLanguage(lang) {
    localStorage.setItem('language', lang);
    loadLanguage(lang);
}

document.addEventListener('DOMContentLoaded', () => {
    const saved = localStorage.getItem('language') || 'pt';
    loadLanguage(saved);
});
