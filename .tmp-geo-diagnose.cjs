require('dotenv').config({ quiet: true });
require('./geo').suggest('Тверская', { city: 'Москва' })
  .then(items => console.log(JSON.stringify({ count: items.length, first: items[0] || null })))
  .catch(error => console.log(JSON.stringify({ name: error.name, message: error.message, status: error.status, code: error.code })));
