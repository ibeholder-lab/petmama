'use strict';
const catDaySteps = [
  ['08:00','Няня пришла','fb71d7a1-bdd2-4862-b5f2-cb00eaf95c24','50% 32%'],['08:05','Покормили','311443d7-dc2b-41ef-b75a-d96e9683acf0','50% 58%'],['08:10','Поменяли воду','7855a964-ff9b-4d91-ba7c-6f6d2e71eb33','66% 58%'],['08:15','Убрали лоток','9ef5f17b-5c4f-44b6-a115-1f7a6dcd4332','48% 56%'],['08:20','Поиграли','4dcead62-39f8-4ae7-92ec-43f9548a9f3f','42% 42%'],['08:25','Отправили фото','a6db4e0a-6a4b-45e3-841d-6ac249335194','57% 42%'],
].map(([time,label,assetId,position])=>({time,label,assetId,position}));
const imageUrl=(assetId,width,height,format)=>`/nanny-photo/${assetId}?width=${width}&height=${height}&fit=cover&format=${format}&quality=82`;
const picture=({assetId,label,position},mobile=false)=>`<picture><source media="(max-width: 700px)" type="image/avif" srcset="${imageUrl(assetId,190,280,'avif')}"><source media="(max-width: 700px)" type="image/webp" srcset="${imageUrl(assetId,190,280,'webp')}"><source type="image/avif" srcset="${imageUrl(assetId,420,620,'avif')}"><img src="${imageUrl(assetId,420,620,'webp')}" alt="${label}" style="object-position:${position}"></picture>`;
module.exports={catDaySteps,picture};
