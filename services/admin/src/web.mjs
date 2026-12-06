import express from 'express';
import {existsSync} from 'node:fs';
import {join,isAbsolute} from 'node:path';
export function installWeb(app,root){
 if(!root||!isAbsolute(root)||!existsSync(join(root,'index.html')))return;
 const headers=(req,res,next)=>{
  res.set('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'");
  res.set('X-Frame-Options','DENY');res.set('Referrer-Policy','no-referrer');res.set('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  res.set('Cache-Control','no-store');next();
 };
 app.get('/',headers,(req,res)=>res.sendFile(join(root,'index.html'),{cacheControl:false,dotfiles:'deny'}));
 app.use('/assets',headers,express.static(join(root,'assets'),{index:false,redirect:false,dotfiles:'deny',cacheControl:false,fallthrough:true}));
}
