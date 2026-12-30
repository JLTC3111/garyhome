import test from 'node:test';
import assert from 'node:assert/strict';
import { budgetForCurrency, filterProperties, propertyMatchExcerpt, readFilters, readKeywords } from '../lib/property-search.ts';
import { propertyTitle, listingCode, amenityLabel } from '../lib/rentals.ts';
const home={id:'one',title_en:'A home in Tay Ho',title_vi:'Căn hộ Tây Hồ',address:'Tô Ngọc Vân',district_slug:'tay-ho',property_type:'Apartment',amenities:['Balcony'],status:'published',availability:'on_request',listing_type:'rent',price:600,bedrooms:2,featured:false,sort_order:0,created_at:'2026-10-21'};
test('Vietnamese search works with and without diacritics',()=>{for(const q of ['tay ho','TÂY HỒ','to ngoc van'])assert.equal(filterProperties([home],{q}).length,1);});
const street={...home,id:'street',title_en:'Lake flat',title_vi:'Căn hộ ven hồ',address:'Phố Vũ Miên, Tây Hồ, Hà Nội'};
const elsewhere={...street,id:'elsewhere',address:'Ô Đồng Lầm, Đống Đa, Hà Nội',description_en:'A quiet area, 20 minutes from Hanoi centre',
 description_vi:'Khu vực yên tĩnh, vừa dọn vào ở. Dịch vụ miễn phí, gần chợ.'};
test('a street name finds the homes on that street, not its words in other sentences',()=>{
 const homes=[street,{...street,id:'english',address:'Vu Mien'},elsewhere],options={neighbourhoods:[{slug:'tay-ho',name:'Tây Hồ'}]};
 const ids=q=>filterProperties(homes,{q},options).map(p=>p.id).sort();
 for(const q of ['Vu Mien','VU MIEN','Vũ Miên','vu m','vũ miê','phố Vũ Miên','duong vu mien','Vu Mien Street','Vu Mien, Tay Ho','vu mien balcony'])
  assert.deepEqual(ids(q),['english','street'],q);
 for(const q of ['khu vuc','dịch vụ','mien phi','miễn phí'])assert.deepEqual(ids(q),['elsewhere'],q);
 // "Hanoi" is also Hà Nội.
 homes.push({...street,id:'one-word',address:'West Lake, Hanoi'});
 assert.deepEqual(ids('hà nội'),['elsewhere','one-word','street']);
 // Part of a name is an ordinary word: "ở Đống Đa" is not the start of Ô Đồng Lầm.
 assert.deepEqual(readKeywords('ở Đống Đa',{properties:homes,neighbourhoods:[]}),['ở','đống đa']);
 assert.deepEqual(ids('ở Đống Đa'),['elsewhere']);
});
test('one unusual address does not narrow common searches',()=>{
 const homes=[street,{...elsewhere,description_vi:'Căn hộ trong khu đô thị, chung cư mới'},{...street,id:'odd',address:'Khu Đô Thị Ciputra'},{...street,id:'odder',address:'Chung Cư Vu Mien Tay Ho'},{...street,id:'long',address:'An Dương Vương'},{...street,id:'short',address:'An Dương'}];
 const terms=q=>readKeywords(q,{properties:homes,neighbourhoods:[{name:'Tây Hồ'}]});
 assert.deepEqual(terms('vu mien tay ho'),['vu mien','tay ho']);
 assert.deepEqual(terms('an duong vuong tay ho'),['an duong vuong','tay ho']);
 assert.deepEqual(terms('an duong 2 phong ngu'),['an duong','2','phong','ngu']);
 const ids=q=>filterProperties(homes,{q}).map(p=>p.id).sort();
 assert.deepEqual(ids('khu do thi'),['elsewhere','odd']);
 assert.deepEqual(ids('chung cu'),['elsewhere','odder']);
 assert.deepEqual(ids('vu mien'),['odder','street']);
 assert.deepEqual(ids('an duong vuong'),['long']);
});
test('typed accents count, and a word or number is not found inside another',()=>{
 const homes=[{...home,id:'plain',description_vi:'Cho thuê trong khu vực yên tĩnh, có điều hòa',description_en:'86m² flat with Wi-Fi, 20 minutes from the centre'},elsewhere,{...home,id:'rooms',description_en:'A 2-Bedroom flat'}];
 const ids=q=>filterProperties(homes,{q}).map(p=>p.id);
 for(const q of ['điều hoà','dieu hoa','wifi','wi-fi','86m2','86m²'])assert.deepEqual(ids(q),['plain'],q);
 for(const q of ['chợ','vụ','vu'])assert.deepEqual(ids(q),['elsewhere'],q);
 for(const q of ['bed','2 bed'])assert.deepEqual(ids(q),['rooms'],q);
 // Nothing has the last word yet, so it may be half typed.
 for(const q of ['khu vự','điê'])assert.ok(ids(q).includes('plain'),q);
 assert.deepEqual(ids('sauna'),[]);
});
test('the excerpt shows the word that was searched, not a longer word before it',()=>{
 assert.equal(propertyMatchExcerpt(elsewhere,['vụ'],'Căn hộ','Tây Hồ','vi'),'… dọn vào ở. Dịch vụ miễn phí, gần chợ.');
 assert.equal(propertyMatchExcerpt(street,['vu mien'],'Căn hộ','Tây Hồ','vi'),'');
});
test('shared keyword URLs search both languages and combine with recorded facilities, location and room filters',()=>{
 const match={...home,description_en:'A reading nook',description_vi:'Gần đường đê',location_vi:'Khu ven hồ',bathrooms:2};
 const query=new URLSearchParams({q:'READING GAN DUONG DE balcony ban cong khu ven ho quang an',district:'tay-ho',type:'Apartment',beds:'2',baths:'2',amenity:'Balcony'});
 const options={neighbourhoods:[{slug:'tay-ho',name:'Quảng An'}]};
 const listings=[match,{...match,id:'draft',status:'draft'},{...match,id:'rented',availability:'rented'},{...match,id:'small',bathrooms:1}];
 assert.deepEqual(filterProperties(listings,readFilters(new URLSearchParams(query.toString())),options).map(row=>row.id),['one']);
 query.set('q','sauna');
 assert.equal(filterProperties(listings,readFilters(query),options).length,0);
});
test('combined filters apply together and exclude unpriced homes within a budget',()=>{const homes=[home,{...home,id:'two',price:null},{...home,id:'three',district_slug:'ba-dinh'}];assert.deepEqual(filterProperties(homes,{district:'tay-ho',max:'600',beds:'2',amenity:'Balcony'}).map(x=>x.id),['one']);});
test('draft, archived, rented, and sold listings stay out of search',()=>{const homes=[home,{...home,status:'draft'},{...home,status:'archived'},{...home,availability:'rented'},{...home,availability:'sold'}];assert.equal(filterProperties(homes,{}).length,1);});
test('unknown prices stay last in either price order',()=>{const homes=[home,{...home,id:'unknown',price:null},{...home,id:'low',price:200}];assert.deepEqual(filterProperties(homes,{sort:'price-low'}).map(x=>x.id),['low','one','unknown']);assert.deepEqual(filterProperties(homes,{sort:'price-high'}).map(x=>x.id),['one','low','unknown']);});
test('monthly budget filters include overlapping price ranges and their endpoints',()=>{
 const ranged={...home,price:600,price_max:800};
 for(const filters of [{min:'700',max:'750'},{min:'800'},{max:'600'},{min:'500',max:'900'}])assert.equal(filterProperties([ranged],filters).length,1);
 for(const filters of [{min:'801'},{max:'599'}])assert.equal(filterProperties([ranged],filters).length,0);
 assert.equal(filterProperties([{...ranged,price_period:'night'}],{min:'700'}).length,0);
 assert.equal(filterProperties([{...ranged,price:null,price_max:null}],{max:'900'}).length,0);
});
test('currency budgets and sorting prefer entered prices and convert only missing quotes',()=>{
 const rate={usdToVnd:25000,updatedAt:new Date(Date.now()-3600000).toISOString(),nextUpdateAt:new Date(Date.now()+86400000).toISOString()};
 const dual={...home,id:'dual',price:600,price_vnd:16000000},vnd={...home,id:'vnd',price:null,price_vnd:17500000},usd={...home,id:'usd',price:700},unknown={...home,id:'unknown',price:null};
 const pricing={currency:'VND',exchangeRate:rate},homes=[unknown,vnd,dual,usd];
 assert.deepEqual(filterProperties([dual],{currency:'VND',max:'15000000'},pricing),[]);
 assert.equal(filterProperties([dual],{currency:'USD',max:'600'},pricing).length,1);
 assert.deepEqual(filterProperties(homes,{currency:'VND',min:'17000000',max:'18000000'},pricing).map(p=>p.id).sort(),['usd','vnd']);
 assert.deepEqual(filterProperties(homes,{min:'650',max:'750'},pricing).map(p=>p.id).sort(),['usd','vnd']);
 assert.deepEqual(filterProperties(homes,{sort:'price-low'},pricing).map(p=>p.id),['dual','vnd','usd','unknown']);
 assert.equal(filterProperties([vnd],{currency:'USD',max:'1000'}).length,0);
});
test('budget controls and active filters can use the same complete currency quote',()=>{
 const now=Date.now();
 const rate={usdToVnd:25000,updatedAt:new Date(now-1000).toISOString(),nextUpdateAt:new Date(now+86400000).toISOString()};
 const budget={min:'600',max:'900',currency:'USD'};
 assert.deepEqual(budgetForCurrency(budget,'VND',rate),{min:'15000000',max:'22500000',currency:'VND'});
 assert.deepEqual(budgetForCurrency(budget,'VND',null),budget);
 assert.deepEqual(budgetForCurrency({},'VND',null),{min:'',max:'',currency:'VND'});
});
test('sale searches never include rentals and no-match searches return an empty result',()=>{assert.equal(filterProperties([home],{listing:'sale'}).length,0);assert.equal(filterProperties([home],{q:'nonexistent'}).length,0);});

test('retired duration parameters do not hide rentals in older bookmarks',()=>{
 const homes=['short','long','both','on_request'].map(term=>({...home,id:term,rental_term:term}));
 const filters=readFilters(new URLSearchParams('term=short&district=tay-ho'));
 assert.equal(filters.term,undefined);assert.equal(filterProperties(homes,filters).length,4);
});
test('IDs, bathroom count, monthly price bounds and repeated amenities apply together',()=>{
 const p={...home,listing_code:'GH-000123',bathrooms:2,price_period:'month',price:60,amenities:['Balcony','Wi-Fi']};
 const filters=readFilters(new URLSearchParams('id=gh-000123&min=50&max=80&baths=2&period=night&amenity=Balcony&amenity=Wi-Fi'));
 assert.equal(filterProperties([p],filters).length,1);
 assert.equal(filters.period,undefined); // old unit parameters cannot silently hide listings
 assert.equal(filterProperties([p],{...filters,period:'night'}).length,1);
 const nightly={...p,id:'nightly',price_period:'night'};
 assert.equal(filterProperties([nightly],{}).length,1);
 assert.equal(filterProperties([nightly],{min:'50',max:'80'}).length,0);
 assert.equal(filterProperties([p],{...filters,amenity:'Balcony,Elevator'}).length,0);
 assert.equal(filterProperties([p],{id:'000123'}).length,1);
 assert.equal(filterProperties([p],{id:'one'}).length,1);
 assert.equal(filterProperties([p],{id:'123'}).length,1);
 assert.equal(filterProperties([p],{min:'61'}).length,0);
});
test('rental type groups preserve legacy studios and villas and never expose a published sale',()=>{
 const homes=[{...home,id:'studio',bedrooms:0,property_type:'Studio'},{...home,id:'villa',property_type:'House & Villa'},{...home,id:'vin',address:'Vinhomes Metropolis'},{...home,id:'sale',listing_type:'sale'}];
 assert.deepEqual(filterProperties(homes,{type:'Apartment',beds:'0'}).map(p=>p.id),['studio']);
 assert.deepEqual(filterProperties(homes,{type:'Villa/Duplex'}).map(p=>p.id),['villa']);
 assert.deepEqual(filterProperties(homes,{type:'Vinhomes'}).map(p=>p.id),['vin']);
 assert.equal(filterProperties(homes,{}).length,3);
});
test('generated titles use recorded facts and confirmed features without inventing area or commercial bedrooms',()=>{
 const p={...home,title_en:'',title_vi:'',area_sqm:null,bathrooms:null,seo_features:['Lake view','Balcony']};
 assert.match(propertyTitle(p,'en','Tây Hồ'),/^2-bedroom apartment for rent in Tây Hồ · Balcony$/);
 assert.match(propertyTitle({...p,area_sqm:80},'vi','Tây Hồ'),/2 phòng ngủ.*80 m²/);
 assert.doesNotMatch(propertyTitle({...p,property_type:'Office & Restaurant',bedrooms:0},'en'),/studio|bedroom/);
 assert.doesNotMatch(propertyTitle({...p,property_type:'Studio',bedrooms:0},'en'),/studio studio/i);
 assert.equal(listingCode({id:'full-real-uuid'}),'full-real-uuid');
});
test('authored listing titles retain street, pets and lake-view details in each language on cards and detail pages',()=>{
 const title_en='3 Bedroom Apartment for Rent in Tay Ho, Hanoi - 160m² on Quang Khanh Street - PETS ALLOWED - LAKE VIEW';
 const title_vi='Căn hộ 3 phòng ngủ cho thuê tại Tây Hồ, Hà Nội - 160m² phố Quảng Khánh - CHO PHÉP THÚ CƯNG - HƯỚNG HỒ';
 const p={...home,title_en,title_vi,bedrooms:3,area_sqm:160,amenities:[],seo_features:[]};
 for(const withFeatures of [false,true]){
  assert.equal(propertyTitle(p,'en','Tây Hồ',withFeatures),title_en);
  assert.equal(propertyTitle(p,'vi','Tây Hồ',withFeatures),title_vi);
 }
 assert.equal(propertyTitle({...p,title_en:'  '+title_en+'  '},'en','Tây Hồ'),title_en);
 assert.equal(propertyTitle({...p,title_vi:'  '},'vi','Tây Hồ'),'Căn hộ 3 phòng ngủ cho thuê tại Tây Hồ · 160 m²');
 assert.equal(propertyTitle({...p,title_en:''},'en','Tây Hồ'),'3-bedroom apartment for rent in Tây Hồ · 160 m²');
 assert.doesNotMatch(propertyTitle({...p,title_vi:'  '},'vi','Tây Hồ'),/PETS ALLOWED|LAKE VIEW|Apartment/);
 assert.doesNotMatch(propertyTitle({...p,title_en:''},'en','Tây Hồ'),/CHO PHÉP|Căn hộ|HƯỚNG HỒ/);
});
test('requirements match legacy amenity spellings without inventing facilities or weakening all-selected matching',()=>{
 const homes=[{...home,id:'matching',amenities:['Pet-friendly','Gym','BBQ','Outdoor Shower','Lakeview']},{...home,id:'partial',amenities:['Pet friendly','Gym']}];
 assert.deepEqual(filterProperties(homes,{amenity:'Pet,Gym,Barbecue,Outdoor shower,Lake view'}).map(p=>p.id),['matching']);
 assert.equal(filterProperties(homes,{amenity:'Sauna'}).length,0);
 assert.equal(amenityLabel('Barbeque','vi'),'BBQ / Khu nướng');assert.equal(amenityLabel('Outdoor Shower','vi'),'Vòi tắm ngoài trời');
});


test('visible ID search accepts padded, short, unhyphenated and pasted GH codes without partial matches',()=>{
 const p={...home,id:'c6e53881-53a0-45cf-bdce-7fe020b0a610',listing_code:'GH-05'};
 for(const id of ['GH-05','gh-05','GH-000005','gh-000005',' GH 000005 ','GH000005','GH–000005','5','000005',p.id])assert.equal(filterProperties([p],{id}).length,1,id);
 for(const id of ['GH-000006','GH-0000','GH-5x','not-a-post'])assert.equal(filterProperties([p],{id}).length,0,id);
 assert.equal(filterProperties([{...p,status:'draft'}],{id:'GH-000005'}).length,0);
 assert.equal(filterProperties([p],{id:'5',district:'ba-dinh'}).length,0);
});

test('campaign parameters never become rental filters or remove repeated amenities',()=>{
 const params=new URLSearchParams('utm_source=mail&utm_campaign=holiday&gclid=sample&beds=2&sort=newest&currency=VND&listing=rent&amenity=Balcony&amenity=Wi-Fi');
 assert.deepEqual(readFilters(params),{beds:'2',sort:'newest',currency:'VND',listing:'rent',amenity:'Balcony,Wi-Fi'});
 assert.equal(params.get('utm_source'),'mail');
});
