function crmRoute(address) {
  const url = new URL(address);
  if (url.origin !== 'https://rus-erp.ru' || !/^\/app(?:\/|$)/.test(url.pathname)) return null;
  const path = url.pathname.replace(/\/$/, '') || '/';
  // Retain path-based hash routes. Drop query strings and ordinary anchors.
  const fragment = /^#!?\//.test(url.hash) ? url.hash.split('?')[0] : '';
  return path + fragment;
}

const overload = '/app/ozon/overload-stats';
const purchased = '/app/ozon/purchased-competitor';
const price = '/app/ozon/price-management';
const commentRoutes = new Set([overload, purchased, price]);

function commentRoute(method, address, source) {
  const url = new URL(address);
  if (url.origin !== 'https://rus-erp.ru') return null;
  if (method === 'POST' && /^\/app\/ozon\/overload-stats\/comments\/\d+\/?$/.test(url.pathname)) {
    return source === overload ? source : null;
  }
  if (method === 'PUT' && url.pathname.replace(/\/$/, '') === purchased + '/update-comment-our-product') {
    return source === purchased || source === price ? source : null;
  }
  return null;
}
