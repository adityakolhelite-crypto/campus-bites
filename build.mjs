import {cpSync,copyFileSync,mkdirSync} from 'node:fs';
mkdirSync('site/photo',{recursive:true});
copyFileSync('index.html','site/index.html');
cpSync('images','site/photo',{recursive:true});
