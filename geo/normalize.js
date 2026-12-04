'use strict';

function componentValue(components, kinds) {
  const wanted = new Set(kinds.map(kind => kind.toLowerCase()));
  const match = (components || []).find(component => {
    const values = Array.isArray(component.kind) ? component.kind : [component.kind];
    return values.some(kind => wanted.has(String(kind || '').toLowerCase()));
  });
  return match ? String(match.name || '').trim() || null : null;
}

function regionValue(components) {
  const candidates = (components || []).filter(component => {
    const values = Array.isArray(component.kind) ? component.kind : [component.kind];
    return values.some(kind => ['region', 'province', 'area'].includes(String(kind || '').toLowerCase()));
  });
  const administrativeRegion = candidates.find(component => /область|край|республика/i.test(String(component.name || '')));
  const match = administrativeRegion || candidates.at(-1);
  return match ? String(match.name || '').trim() || null : null;
}

function normalizeSuggestion(item = {}) {
  const components = item.address?.component || [];
  const tags = Array.isArray(item.tags) ? item.tags.map(String) : [];
  return {
    formattedAddress: String(item.address?.formatted_address || item.title?.text || '').trim(),
    country: componentValue(components, ['country']),
    region: regionValue(components),
    city: componentValue(components, ['locality']),
    street: componentValue(components, ['street']),
    house: componentValue(components, ['house']),
    entrance: componentValue(components, ['entrance']),
    latitude: null,
    longitude: null,
    precision: tags.includes('house') || tags.includes('entrance') ? 'suggested_house' : null,
    provider: 'yandex',
    providerId: String(item.uri || '').trim() || null,
    title: String(item.title?.text || '').trim(),
    subtitle: String(item.subtitle?.text || '').trim(),
    hasHouse: tags.includes('house') || tags.includes('entrance') || Boolean(componentValue(components, ['house'])),
  };
}

function normalizeGeocoderMember(member = {}) {
  const object = member.GeoObject || member;
  const metadata = object.metaDataProperty?.GeocoderMetaData || {};
  const address = metadata.Address || {};
  const components = address.Components || [];
  const [longitude, latitude] = String(object.Point?.pos || '').trim().split(/\s+/).map(Number);
  return {
    formattedAddress: String(address.formatted || metadata.text || '').trim(),
    country: componentValue(components, ['country']),
    region: regionValue(components),
    city: componentValue(components, ['locality']),
    street: componentValue(components, ['street']),
    house: componentValue(components, ['house']),
    entrance: componentValue(components, ['entrance']),
    latitude: Number.isFinite(latitude) ? latitude : null,
    longitude: Number.isFinite(longitude) ? longitude : null,
    precision: String(metadata.precision || '').trim() || null,
    provider: 'yandex',
    providerId: String(object.uri || '').trim() || null,
    kind: String(metadata.kind || '').trim() || null,
  };
}

function geocoderMembers(payload = {}) {
  return payload.response?.GeoObjectCollection?.featureMember || [];
}

module.exports = { componentValue, regionValue, normalizeSuggestion, normalizeGeocoderMember, geocoderMembers };
