/* Automatic transmission controller for the shared engine/brakes. */
(function(g){
 'use strict';
 function Automatic(){this.mode='D';this.shiftDelay=0;this.lastChange=0;}
 Automatic.prototype.select=function(mode, speed, brake){
   if (!['D','N','R'].includes(mode)) return false;
   if (mode === this.mode) return true;
   if (mode !== 'N' && (Math.abs(speed)>.65 || (brake<.22 && Math.abs(speed)>.13))) return false;
   this.mode=mode;this.shiftDelay=.17;this.lastChange=0;return true;
 };
 Automatic.prototype.step=function(dt,drive,control){
   this.lastChange=Math.max(0,this.lastChange-dt);this.shiftDelay=Math.max(0,this.shiftDelay-dt);
   const v=Math.abs(drive.speed), pedal=control.throttle;
   let gear=drive.gear;
   if(this.mode==='N') gear=0;
   else if(this.mode==='R') gear=-1;
   else if(gear<1)gear=1;
   else if(this.lastChange<=0){
     if(gear<5 && drive.drivelineRpm()>4200+pedal*1750)gear++;
     else if(gear>1 && (drive.drivelineRpm()<1750+pedal*280 || v<2.75))gear--;
   }
   if(gear!==drive.gear){drive.gear=gear;this.shiftDelay=Math.max(.13,this.shiftDelay);this.lastChange=.53;}
   if(!drive.engineOn && pedal>.12) {drive.clutchPedal=1;drive.startEngine();}
   if (this.mode==='N' || this.shiftDelay>0 || control.handbrake || (control.brake>.12 && v<2.2)) {
     control.clutch=1;
   } else if(v<3.6){
     const load=Math.max(0,Math.min(1,v/3.5));
     control.clutch=.535-load*.176-(pedal*.066);
     control.throttle=Math.max(pedal,.11*(1-load));
   } else control.clutch=0;
   if (this.mode==='R' && v>10) control.throttle=0;
   return control;
 };
 if(typeof module!=='undefined')module.exports=Automatic;
 g.Automatic=Automatic;
})(typeof window==='undefined'?globalThis:window);
