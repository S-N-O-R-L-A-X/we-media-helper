const fs = require('fs');
const path = 'node_modules/tieba.js/dist/generated';

const files = fs.readdirSync(path);
files.filter(f => f.endsWith('.js')).forEach(f => {
    let content = fs.readFileSync(path + '/' + f, 'utf8');
    // Only fix import statements at start of lines (indented or not)
    // Pattern matches: import {...} from './Xxx' -> import {...} from './Xxx.js'
    content = content.replace(/^import .+ from ['"]\.\/([^'"]+)['"];?$/gm, function(match) {
        const matchStr = match.match(/from ['"](\.\/[^'"]+)['"]/);
        if (matchStr) {
            const oldPath = matchStr[1];
            // Don't add extension if already has .js
            if (oldPath.endsWith('.js')) {
                return match;
            }
            return match.replace(oldPath, oldPath + '.js');
        }
        return match;
    });
    fs.writeFileSync(path + '/' + f, content);
});
console.log('Done fixing imports');