export async function navigate(page,id){
 const button=page.locator(`#main-navigation [data-nav="${id}"]`);
 if(['association','teams'].includes(id)&&!await button.count()){
  await navigate(page,'settings');
  await page.locator(`main a[href="#${id}"]`).click();
  return;
 }
 if(!(await page.locator('#main-navigation').isVisible())||await page.locator('#main-navigation').evaluate(e=>e.inert))await page.locator('#menu-toggle').click();
 await page.locator('#main-navigation').waitFor({state:'visible'});
 const group=button.locator('..');if(await group.evaluate(e=>e.tagName==='DETAILS'&&!e.open))await group.locator('summary').click();
 await button.click();
}
