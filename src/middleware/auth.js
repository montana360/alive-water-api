const jwt = require('jsonwebtoken');
const { query } = require('../db');
async function authenticate(req,res,next){
 try {
  const header=req.headers.authorization||''; const token=header.startsWith('Bearer ')?header.slice(7):null;
  if(!token) return res.status(401).json({message:'Authentication required'});
  const payload=jwt.verify(token,process.env.JWT_SECRET);
  const result=await query('SELECT id,full_name,email,role,is_active FROM users WHERE id=$1',[payload.sub]);
  if(!result.rowCount || !result.rows[0].is_active) return res.status(401).json({message:'Account unavailable'});
  req.user=result.rows[0]; next();
 } catch(e){ return res.status(401).json({message:'Invalid or expired token'}); }
}
function allow(...roles){return (req,res,next)=>roles.includes(req.user?.role)?next():res.status(403).json({message:'You do not have permission to perform this action'});}
module.exports={authenticate,allow};
