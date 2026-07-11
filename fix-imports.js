const fs = require('fs');
const path = 'node_modules/tieba.js/dist/generated';

const files = fs.readdirSync(path);
files.filter(f => f.endsWith('.js')).forEach(f => {
    let content = fs.readFileSync(path + '/' + f, 'utf8');
    content = content.replace(/from ['"]\.\/([^'"]+)['"]/g, "from './$1.js'");
    fs.writeFileSync(path + '/' + f, content);
});
console.log('Done fixing imports');